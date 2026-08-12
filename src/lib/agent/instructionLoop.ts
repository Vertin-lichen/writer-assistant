import type { AgentRequestMessage, AppSettings, ToolCall } from '@/types'
import { streamChat } from '@/lib/api'
import { STORY_TOOLS, executeStoryTool } from './storyTools'
import { INSTRUCTION_TOOLS, executeInstructionTool } from './instructionTools'
import { parseDsml } from './dsmlParser'

const MAX_TOOL_ROUNDS = 10
const ALL_TOOLS = [...STORY_TOOLS, ...INSTRUCTION_TOOLS]

export interface InstructionCallbacks {
  onContent: (fullContent: string) => void
  onReasoning?: (fullReasoning: string) => void
  onToolCall?: (name: string) => void
  onToolResult?: (name: string, result: string) => void
}

export async function runInstructionLoop(
  settings: AppSettings,
  systemPrompt: string,
  userInstruction: string,
  workspaceId: string,
  novelId: string,
  autoUpdate: boolean,
  history: AgentRequestMessage[],
  cb: InstructionCallbacks,
  signal?: AbortSignal,
): Promise<string> {
  const messages: AgentRequestMessage[] = [
    ...history,
    { role: 'user', content: userInstruction },
  ]
  let finalContent = ''

  for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
    const isLastRound = round === MAX_TOOL_ROUNDS
    let content = ''
    let reasoning = ''
    let toolCalls: ToolCall[] = []

    for await (const chunk of streamChat(settings, messages, {
      systemPrompt,
      tools: ALL_TOOLS,
      toolChoice: isLastRound ? 'none' : 'auto',
      overrides: { responseMode: settings.responseMode, reasoningEffort: settings.reasoningEffort },
      signal,
    })) {
      if (chunk.content) { content += chunk.content; cb.onContent(content) }
      if (chunk.reasoningContent) { reasoning += chunk.reasoningContent; cb.onReasoning?.(reasoning) }
      if (chunk.toolCalls) toolCalls = chunk.toolCalls
    }

    if (toolCalls.length === 0) {
      // 兜底：再次检测 content 是否含 DSML
      const dsml = parseDsml(content)
      if (dsml && dsml.toolCalls.length > 0) {
        toolCalls = dsml.toolCalls
        content = dsml.stripped
        console.warn('[instructionLoop] recovered DSML toolCalls at loop level, count:', toolCalls.length)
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
    })

    for (const call of toolCalls) {
      cb.onToolCall?.(call.function.name)
      let result: string
      if (INSTRUCTION_TOOLS.some((t) => t.function.name === call.function.name)) {
        result = await executeInstructionTool(workspaceId, novelId, call, autoUpdate, 'instruction')
      } else {
        result = await executeStoryTool(workspaceId, call)
      }
      cb.onToolResult?.(call.function.name, result)
      messages.push({ role: 'tool', tool_call_id: call.id, content: result })
    }
    // 清空显示区，让下一轮的 content 单独显示
    cb.onContent('')
  }

  return finalContent
}
