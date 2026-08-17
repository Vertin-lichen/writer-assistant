import type { AppSettings, AgentRequestMessage, ToolCall, MessageMetrics } from '@/types'
import { streamChat } from '@/lib/api'
import { STORY_TOOLS, executeStoryTool } from './storyTools'
import { INSTRUCTION_TOOLS, executeInstructionTool } from './instructionTools'
import { SEARCH_TOOLS, SEARCH_GUIDE_PROMPT, createBudgetGuard, executeSearchTool, isSearchTool, type BudgetGuard } from './searchTools'
import { parseDsml } from './dsmlParser'

const MAX_TOOL_ROUNDS = 10

export interface WritingLoopCallbacks {
  onContent: (fullContent: string) => void
  onReasoning?: (fullReasoning: string) => void
  onToolCall?: (name: string, args: unknown, callId: string) => void
  onToolResult?: (name: string, result: string) => void
  onChapterCreated?: (chapterId: string, title: string) => void
  /** 流式 metrics 回调（用于 UI 展示 tok/s） */
  onMetrics?: (m: Partial<MessageMetrics> & { tokensPerSecond: number }) => void
  /** 流式结束回调 */
  onStreamEnd?: (m: MessageMetrics) => void
}

/**
 * 创作区 Agent Loop
 * - 写作模式：注入 STORY_TOOLS（只读）+ INSTRUCTION_TOOLS（写入，用于章节落库）
 * - 指令模式：注入全部工具
 *
 * 与 builderLoop 区别：
 * 1. 写作模式也允许 AI 调用 add_chapter 工具落库
 * 2. 多轮对话（history 完整保留）
 * 3. 不再依赖 chapterSession 状态机
 */
export async function runWritingLoop(
  settings: AppSettings,
  systemPrompt: string,
  userMessage: string,
  workspaceId: string,
  novelId: string,
  history: AgentRequestMessage[],
  mode: 'writing' | 'instruction',
  cb: WritingLoopCallbacks,
  signal?: AbortSignal,
  searchEnabled?: boolean,
): Promise<string> {
  const messages: AgentRequestMessage[] = [
    ...history,
    { role: 'user', content: userMessage },
  ]

  // 联网检索：全局开关 + 单条快关 + 已配置 Key 才注入
  const useSearch = !!(searchEnabled && settings.searchEnabled && settings.baiduSearchApiKey)
  const guard: BudgetGuard | null = useSearch ? createBudgetGuard(settings) : null
  const ALL_TOOLS = [
    ...STORY_TOOLS,
    ...INSTRUCTION_TOOLS,
    ...(useSearch ? SEARCH_TOOLS : []),
  ]
  const finalSystemPrompt = useSearch ? systemPrompt + SEARCH_GUIDE_PROMPT : systemPrompt
  let finalContent = ''
  let chapterCreatedId: string | undefined
  // 写作模式默认用 deep_think + max，指令模式用用户配置
  const writingMode = settings.responseMode === 'fast' ? 'deep_think' : settings.responseMode
  const writingEffort = mode === 'writing' ? 'max' : settings.reasoningEffort
  const baseMode = mode === 'writing' ? (writingMode as 'fast' | 'think' | 'deep_think') : settings.responseMode

  for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
    const isLastRound = round === MAX_TOOL_ROUNDS
    let content = ''
    let reasoning = ''
    let toolCalls: ToolCall[] = []

    // 流式 metrics 采集
    const reqStart = Date.now()
    let firstTokenMs: number | null = null
    let lastUsage: { promptTokens?: number; completionTokens?: number; totalTokens?: number; reasoningTokens?: number } | undefined
    let accumCompletionTokens = 0
    let lastSampleTime = reqStart
    let lastSampleContentLen = 0

    for await (const chunk of streamChat(settings, messages, {
      systemPrompt: finalSystemPrompt,
      tools: ALL_TOOLS,
      toolChoice: isLastRound ? 'none' : 'auto',
      overrides: {
        responseMode: baseMode,
        reasoningEffort: writingEffort,
      },
      signal,
    })) {
      if (chunk.content) {
        content += chunk.content
        cb.onContent(content)
      }
      if (chunk.reasoningContent) {
        reasoning += chunk.reasoningContent
        cb.onReasoning?.(reasoning)
      }
      if (chunk.toolCalls && chunk.toolCalls.length > 0) {
        toolCalls = chunk.toolCalls
      }
      if (chunk.firstTokenMs && firstTokenMs === null) {
        firstTokenMs = chunk.firstTokenMs
      }
      if (chunk.usage) {
        lastUsage = chunk.usage
        if (chunk.usage.completionTokens) {
          accumCompletionTokens = chunk.usage.completionTokens
        }
      }

      // 每 0.5 秒采样一次 tok/s
      const now = Date.now()
      if (now - lastSampleTime >= 500) {
        const elapsed = (now - lastSampleTime) / 1000
        const contentDelta = content.length - lastSampleContentLen
        // 用字符数估算 token 数（CJK 0.6 近似）
        const estimatedTokens = Math.max(accumCompletionTokens, Math.round(contentDelta * 0.6))
        const tps = elapsed > 0 ? estimatedTokens / elapsed : 0
        cb.onMetrics?.({
          tokensPerSecond: tps,
          firstTokenMs: firstTokenMs ?? undefined,
          durationMs: now - reqStart,
          reasoningTokens: lastUsage?.reasoningTokens,
        })
        lastSampleTime = now
        lastSampleContentLen = content.length
      }
    }

    // 流结束：发出最终 metrics
    const durationMs = Date.now() - reqStart
    const finalTps = durationMs > 0 && accumCompletionTokens > 0
      ? (accumCompletionTokens / (durationMs / 1000))
      : 0
    cb.onStreamEnd?.({
      completionTokens: lastUsage?.completionTokens ?? 0,
      promptTokens: lastUsage?.promptTokens ?? 0,
      totalTokens: lastUsage?.totalTokens ?? 0,
      reasoningTokens: lastUsage?.reasoningTokens ?? 0,
      durationMs,
      tokensPerSecond: finalTps,
      firstTokenMs: firstTokenMs ?? undefined,
      model: settings.model,
    })

    if (toolCalls.length === 0) {
      // 兜底：再次检测 content 是否含 DSML（防止 api.ts 改动失效）
      const dsml = parseDsml(content)
      if (dsml && dsml.toolCalls.length > 0) {
        toolCalls = dsml.toolCalls
        content = dsml.stripped
        console.warn('[writingLoop] recovered DSML toolCalls at loop level, count:', toolCalls.length)
      } else {
        finalContent = content
        break
      }
    }

    messages.push({
      role: 'assistant',
      content: content || null,
      tool_calls: toolCalls,
      reasoning_content: reasoning || undefined,
    } as AgentRequestMessage)

    for (const call of toolCalls) {
      let args: unknown = {}
      try {
        args = JSON.parse(call.function.arguments || '{}')
      } catch {}
      cb.onToolCall?.(call.function.name, args, call.id)

      let result: string
      if (useSearch && isSearchTool(call.function.name)) {
        result = await executeSearchTool(call, settings, guard!)
      } else if (INSTRUCTION_TOOLS.some((t) => t.function.name === call.function.name)) {
        result = await executeInstructionTool(workspaceId, novelId, call, true, mode, settings.inspirationFreeAccess)
        // 拦截 add_chapter，回调 UI（从结果中解析章节 ID）
      if (call.function.name === 'add_chapter') {
        // chapters:add 返回章节 meta（在 instructionTools 内调用）
        // 这里从结果字符串尝试解析或直接调 list 取最新
        try {
          const all = await window.api.chapters.list(novelId)
          const latest = all[all.length - 1]
          if (latest) {
            chapterCreatedId = latest.id
            cb.onChapterCreated?.(latest.id, latest.title)
          }
        } catch {}
      }
      } else {
        result = await executeStoryTool(workspaceId, call)
      }
      cb.onToolResult?.(call.function.name, result)
      messages.push({
        role: 'tool',
        tool_call_id: call.id,
        content: result,
      } as AgentRequestMessage)
    }
    cb.onContent('')
  }

  // 兜底回填：写作模式下若 finalContent 为空但已创建章节，从章节文件回填正文
  if (mode === 'writing' && !finalContent && chapterCreatedId) {
    try {
      const ch = await window.api.chapters.get(chapterCreatedId)
      if (ch?.content) {
        finalContent = ch.content
        cb.onContent(finalContent)
        console.warn('[writingLoop] backfilled finalContent from chapter', chapterCreatedId)
      }
    } catch (e) {
      console.error('[writingLoop] backfill failed:', e)
    }
  }

  return finalContent
}
