import type { AgentRequestMessage, AppSettings, ToolCall } from '@/types'
import { streamChat } from '@/lib/api'
import { STORY_TOOLS, executeStoryTool } from './storyTools'
import { parseDsml } from './dsmlParser'

const MAX_TOOL_ROUNDS = 5

export interface AgentLoopCallbacks {
  onContent: (fullContent: string) => void
  onReasoning?: (fullReasoning: string) => void
  onToolCall?: (call: ToolCall, round: number) => void
}

export async function runBuilderLoop(
  settings: AppSettings,
  systemPrompt: string,
  userPrompt: string,
  workspaceId: string,
  writingMode: { responseMode: AppSettings['responseMode']; reasoningEffort: 'high' | 'max' },
  cb: AgentLoopCallbacks,
  signal?: AbortSignal,
): Promise<string> {
  const messages: AgentRequestMessage[] = [{ role: 'user', content: userPrompt }]
  let finalContent = ''

  for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
    const isLastRound = round === MAX_TOOL_ROUNDS
    let content = ''
    let reasoning = ''
    let toolCalls: ToolCall[] = []

    for await (const chunk of streamChat(settings, messages, {
      systemPrompt,
      tools: STORY_TOOLS,
      toolChoice: isLastRound ? 'none' : 'auto',
      overrides: writingMode,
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
        console.warn('[builderLoop] recovered DSML toolCalls at loop level, count:', toolCalls.length)
      } else {
        finalContent = content
        break
      }
    }

    messages.push({
      role: 'assistant', content: content || null, tool_calls: toolCalls,
      reasoning_content: reasoning || undefined,
    })
    for (const call of toolCalls) {
      cb.onToolCall?.(call, round)
      const result = await executeStoryTool(workspaceId, call)
      messages.push({ role: 'tool', tool_call_id: call.id, content: result })
    }
    cb.onContent('')
  }

  return finalContent
}
