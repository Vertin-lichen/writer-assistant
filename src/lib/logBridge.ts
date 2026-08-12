// 渲染进程调主进程写日志的桥（避免循环依赖）
import type { AgentLogEntry, AgentLogType } from '@/types'

let counter = 0

export function genLogId(): string {
  counter++
  return `log_${Date.now()}_${counter.toString(36)}`
}

/** FNV-1a 哈希，避免引入 crypto */
export function hashPrompt(prompt: string): string | undefined {
  if (!prompt) return undefined
  let h = 0x811c9dc5
  for (let i = 0; i < prompt.length; i++) {
    h ^= prompt.charCodeAt(i)
    h = (h * 0x01000193) >>> 0
  }
  return h.toString(16).padStart(8, '0').slice(0, 12)
}

/** 渲染进程主动写日志（异步，不阻塞主流程） */
export function writeLog(entry: {
  type: AgentLogType
  sessionId?: string
  novelId?: string
  chapterId?: string
  workspaceId?: string
  [key: string]: unknown
}): void {
  try {
    void window.api.agentLogs.write({
      id: genLogId(),
      timestamp: Date.now(),
      ...entry,
    })
  } catch (e) {
    console.warn('[logBridge] write failed:', e)
  }
}
