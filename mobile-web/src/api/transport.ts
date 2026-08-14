/**
 * 传输层门面（M1 局域网直连 + M2 服务器中转 自动切换）
 *
 * 视图层只调用本文件的 get / post / streamSSE，无需关心底层是 HTTP 还是 WS。
 * 链路选择规则（按"配对时填写的服务器地址"判断）：
 *   - 私有地址（192.168.x / 10.x / 172.16-31.x / localhost）→ 局域网直连（HTTP），
 *     先以 200ms 超时探测 /api/health，通则用 HttpTransport。
 *   - 公网/中继地址（如 https://relay.luolichen.top）→ 经中继 WS 透传（WSTransport）。
 *
 * 说明：当前手机端仅保存"一个配对服务器地址"。在家用局域网地址配对即走 M1；
 * 离家用中继地址配对即走 M2。若需"同一配对内自动在局域网/中继间_failover"，
 * 需额外保存中继地址，后续可扩展。
 */

import {
  get as httpGet,
  post as httpPost,
  getToken,
  getServerUrl,
  getDeviceId,
  normalizeServerUrl,
} from './client'
import { streamSSE as httpStream, SSEHandlers } from './sse'
import { RelaySocket } from './ws'

export type TransportMode = 'lan' | 'relay'

export interface Transport {
  mode: TransportMode
  get<T>(path: string): Promise<T>
  post<T>(path: string, body?: unknown): Promise<T>
  streamSSE(path: string, body: unknown, handlers: SSEHandlers, signal?: AbortSignal): Promise<void>
}

// ===== HTTP 传输（局域网直连，复用现有 client/sse）=====

class HttpTransport implements Transport {
  mode: TransportMode = 'lan'
  get<T>(path: string): Promise<T> {
    return httpGet<T>(path)
  }
  post<T>(path: string, body?: unknown): Promise<T> {
    return httpPost<T>(path, body)
  }
  streamSSE(path: string, body: unknown, handlers: SSEHandlers, signal?: AbortSignal): Promise<void> {
    return httpStream(path, body, handlers, signal)
  }
}

// ===== WS 传输（中继，经 relay）=====

class WSTransport implements Transport {
  mode: TransportMode = 'relay'
  private socket: RelaySocket

  constructor(socket: RelaySocket) {
    this.socket = socket
  }

  private json<T>(method: string, path: string, body?: unknown): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      this.socket
        .request(method, path, body, {
          onJson: (data) => resolve(data as T),
          onError: (e) => reject(e),
        })
        .catch(reject)
    })
  }

  get<T>(path: string): Promise<T> {
    return this.json<T>('GET', path)
  }

  post<T>(path: string, body?: unknown): Promise<T> {
    return this.json<T>('POST', path, body)
  }

  streamSSE(path: string, body: unknown, handlers: SSEHandlers, signal?: AbortSignal): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      let doneCalled = false
      const finish = () => {
        if (doneCalled) return
        doneCalled = true
        handlers.onDone?.()
        resolve()
      }
      if (signal) {
        if (signal.aborted) {
          finish()
          return
        }
        signal.addEventListener('abort', () => finish())
      }
      this.socket
        .request('POST', path, body, {
          onChunk: (chunk) => {
            const trimmed = chunk.trim()
            if (!trimmed) return
            try {
              const event = JSON.parse(trimmed)
              handlers.onChunk?.(event)
              if (event.type === 'chat_done' || event.type === 'error') finish()
            } catch {
              // 跳过不可解析行
            }
          },
          onDone: () => finish(),
          onError: (e) => {
            handlers.onError?.(e)
            reject(e)
          },
        })
        .catch((e) => {
          handlers.onError?.(e)
          reject(e)
        })
    })
  }
}

// ===== 链路选择 =====

function isPrivateHost(host: string): boolean {
  if (host === 'localhost' || host === '127.0.0.1' || host === '[::1]') return true
  const m = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/)
  if (!m) return false
  const a = Number(m[1])
  const b = Number(m[2])
  if (a === 10) return true
  if (a === 192 && b === 168) return true
  if (a === 172 && b >= 16 && b <= 31) return true
  if (a === 169 && b === 254) return true
  return false
}

function toHttpUrl(serverUrl: string): string {
  return normalizeServerUrl(serverUrl)
}

function toWsUrl(serverUrl: string): string {
  return normalizeServerUrl(serverUrl).replace(/^https?/, 'wss') + '/connect'
}

let activeTransport: Transport | null = null
let activeMode: TransportMode | null = null

// ===== relay status 事件上抛（供 UI 即时感知 PC 离线）=====
let relayStatusListener: ((event: string) => void) | null = null

/** 注册 relay status 监听（如 'pc_disconnected' / 'pc_connected'） */
export function onRelayStatus(fn: (event: string) => void) {
  relayStatusListener = fn
}

function notifyRelayStatus(event: string) {
  relayStatusListener?.(event)
}

export function getMode(): TransportMode | null {
  return activeMode
}

export async function ensureConnected(): Promise<Transport> {
  if (activeTransport) return activeTransport

  const serverUrl = getServerUrl()
  const token = getToken()
  const deviceId = getDeviceId()
  if (!serverUrl) throw new Error('未配置服务器地址')
  if (!token) throw new Error('未配对，请先配对连接')
  if (!deviceId) throw new Error('缺少 deviceId，请重新配对')

  const httpUrl = toHttpUrl(serverUrl)
  const host = new URL(httpUrl).hostname
  const lan = isPrivateHost(host)

  if (lan) {
    // 局域网直连优先：200ms 探测 health
    try {
      const ctrl = new AbortController()
      const timer = setTimeout(() => ctrl.abort(), 200)
      const resp = await fetch(`${httpUrl}/api/health`, { signal: ctrl.signal })
      clearTimeout(timer)
      if (!resp.ok) throw new Error('health 非 200')
    } catch {
      throw new Error('局域网不可达，请改用中转服务器地址重新配对')
    }
    activeTransport = new HttpTransport()
    activeMode = 'lan'
    return activeTransport
  }

  // 公网/中继地址：经 WS 透传
  const socket = new RelaySocket(toWsUrl(serverUrl), token, deviceId)
  // P0-2：链路劣化（请求超时）→ 关闭当前 socket 并重建传输层
  socket.onStale = () => {
    try { socket.close() } catch { /* noop */ }
    resetTransport()
  }
  // P0-3：relay 下发 PC 离线/上线事件 → 重建 + 通知 UI
  socket.onStatus = (data) => {
    if (data.event === 'pc_disconnected') {
      try { socket.close() } catch { /* noop */ }
      resetTransport()
      notifyRelayStatus('pc_disconnected')
    } else if (data.event === 'pc_connected') {
      notifyRelayStatus('pc_connected')
    }
  }
  await socket.connect()
  activeTransport = new WSTransport(socket)
  activeMode = 'relay'
  return activeTransport
}

export function resetTransport() {
  if (activeTransport && activeTransport.mode === 'relay') {
    // WSTransport 内部 socket 未暴露，简单丢弃引用；下次 ensureConnected 重建
  }
  activeTransport = null
  activeMode = null
}

// ===== 门面（供视图调用）=====

export async function get<T>(path: string): Promise<T> {
  const t = await ensureConnected()
  return t.get<T>(path)
}

export async function post<T>(path: string, body?: unknown): Promise<T> {
  const t = await ensureConnected()
  return t.post<T>(path, body)
}

export async function streamSSE(
  path: string,
  body: unknown,
  handlers: SSEHandlers,
  signal?: AbortSignal,
): Promise<void> {
  const t = await ensureConnected()
  return t.streamSSE(path, body, handlers, signal)
}
