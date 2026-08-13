/**
 * SSE 流式接收
 *
 * 用 fetch + ReadableStream 解析 SSE 流（不用 EventSource，因为 chat/writing 是 POST）。
 * 与 server.js 的 SSE 事件格式对齐。
 */

import type { SSEEvent } from '../types'
import { getToken, getServerUrl } from './client'

export interface SSEHandlers {
  onChunk?: (event: SSEEvent) => void
  onError?: (error: Error) => void
  onDone?: () => void
}

/**
 * 发起 SSE 流式请求
 * @param path API 路径（如 /api/chat）
 * @param body 请求体
 * @param handlers 事件回调
 * @param signal AbortSignal（用于中断）
 */
export async function streamSSE(
  path: string,
  body: unknown,
  handlers: SSEHandlers,
  signal?: AbortSignal,
): Promise<void> {
  const token = getToken()
  if (!token) {
    handlers.onError?.(new Error('未配对'))
    return
  }

  const server = getServerUrl()
  if (!server) {
    handlers.onError?.(new Error('未配置服务器地址'))
    return
  }

  const baseUrl = server.startsWith('http') ? server : `http://${server}`

  let resp: Response
  try {
    resp = await fetch(`${baseUrl}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(body),
      signal,
    })
  } catch (err) {
    // AbortError 不报错
    if (err instanceof Error && err.name === 'AbortError') return
    handlers.onError?.(err as Error)
    return
  }

  if (resp.status === 401) {
    handlers.onError?.(new Error('Token 失效，请重新配对'))
    return
  }

  if (!resp.ok) {
    const err = await resp.json().catch(() => ({ error: `HTTP ${resp.status}` }))
    handlers.onError?.(new Error(err.error || `请求失败: ${resp.status}`))
    return
  }

  if (!resp.body) {
    handlers.onError?.(new Error('响应体为空'))
    return
  }

  const reader = resp.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break

      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split('\n')
      buffer = lines.pop() || ''

      for (const line of lines) {
        const trimmed = line.trim()
        if (!trimmed || !trimmed.startsWith('data:')) continue

        const jsonStr = trimmed.slice(5).trim()
        try {
          const event: SSEEvent = JSON.parse(jsonStr)
          handlers.onChunk?.(event)

          // chat_done 或 error 表示流结束
          if (event.type === 'chat_done' || event.type === 'error') {
            handlers.onDone?.()
            return
          }
        } catch {
          // skip unparseable lines
        }
      }
    }
    handlers.onDone?.()
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') return
    handlers.onError?.(err as Error)
  }
}
