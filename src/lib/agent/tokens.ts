import type { AgentRequestMessage } from '@/types'

export interface TokenBreakdown {
  input: number
  reasoning: number
  output: number
  total: number
}

let cachedStatus: { loaded: boolean; hasFile: boolean } | null = null

export async function getTokenStatus(): Promise<{ loaded: boolean; hasFile: boolean }> {
  if (!cachedStatus) {
    cachedStatus = await window.api.tokens.status()
  }
  return cachedStatus
}

export async function countTokens(text: string): Promise<number> {
  if (!text) return 0
  try {
    return await window.api.tokens.count(text)
  } catch {
    return estimateApprox(text)
  }
}

export async function countMessagesTokens(
  messages: AgentRequestMessage[],
): Promise<TokenBreakdown> {
  if (!messages || messages.length === 0) {
    return { input: 0, reasoning: 0, output: 0, total: 0 }
  }
  try {
    return await window.api.tokens.countMessages(messages)
  } catch {
    let input = 0
    let reasoning = 0
    let output = 0
    for (const m of messages) {
      const c = typeof m.content === 'string' ? m.content : ''
      if (m.role === 'user' || m.role === 'system') {
        input += estimateApprox(c)
      } else if (m.role === 'assistant') {
        output += estimateApprox(c)
        if (m.reasoning_content) reasoning += estimateApprox(m.reasoning_content)
        // tool_calls JSON 计入 output（与服务端 tokens.js 对齐）
        if (m.tool_calls) {
          for (const tc of m.tool_calls) output += estimateApprox(JSON.stringify(tc))
        }
      } else if (m.role === 'tool') {
        // tool 结果计入 input（与服务端 tokens.js 对齐：prompt = system + user + tool）
        input += estimateApprox(c)
      }
    }
    return { input, reasoning, output, total: input + reasoning + output }
  }
}

/** 同步估算（仅用于 UI 防抖时的快速预览） */
export function estimateApprox(text: string): number {
  if (!text) return 0
  let cjk = 0
  let other = 0
  for (const ch of text) {
    if (/[\u3000-\u9fff\uff00-\uffef\u3040-\u30ff\uac00-\ud7af]/.test(ch)) cjk++
    else other++
  }
  return Math.ceil(cjk * 0.6 + other / 4)
}

/** 同步估算的旧名别名，向后兼容 */
export const estimateTokens = estimateApprox
