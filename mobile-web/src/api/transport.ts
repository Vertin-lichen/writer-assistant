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
  getLanIp,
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

/** 探测局域网直连是否可达（200ms 超时） */
async function probeLan(lanIp: string): Promise<boolean> {
  try {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), 200)
    const resp = await fetch(`http://${lanIp}:17530/api/health`, { signal: ctrl.signal })
    clearTimeout(timer)
    return resp.ok
  } catch {
    return false
  }
}

/**
 * 计算期望链路模式（P2 真·双重连接漫游）：
 *   - 若配对时下发过局域网地址（lanIp）：LAN 可达则优先 'lan'（低延迟），否则 'relay'（兜底）。
 *   - 否则向后兼容：按"配对地址是否为私网"判定（旧配对无 lanIp 的情况）。
 * 不做网络请求（仅用于快速判定兜底），实时可达性由 probeLan 决定。
 */
function computeDesiredMode(): { mode: TransportMode; lanIp?: string; serverUrl: string } {
  const serverUrl = getServerUrl() || ''
  const lanIp = getLanIp() || undefined
  if (lanIp) {
    return { mode: 'lan', lanIp, serverUrl }
  }
  const host = (() => {
    try { return new URL(toHttpUrl(serverUrl)).hostname } catch { return serverUrl }
  })()
  return { mode: isPrivateHost(host) ? 'lan' : 'relay', serverUrl }
}

let activeTransport: Transport | null = null
let activeMode: TransportMode | null = null
let activeLanIp: string | null = null
let activeStreams = 0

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

/** 构建一条 relay 传输（含 P0-2/3 自愈回调）并连接。 */
async function buildRelayTransport(serverUrl: string, token: string, deviceId: string): Promise<Transport> {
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
  return new WSTransport(socket)
}

export async function ensureConnected(): Promise<Transport> {
  if (activeTransport) return activeTransport

  const serverUrl = getServerUrl()
  const token = getToken()
  const deviceId = getDeviceId()
  if (!serverUrl) throw new Error('未配置服务器地址')
  if (!token) throw new Error('未配对，请先配对连接')
  if (!deviceId) throw new Error('缺少 deviceId，请重新配对')

  const desired = computeDesiredMode()

  // C2：LAN 优先（若配对下发过 lanIp）
  if (desired.lanIp && (await probeLan(desired.lanIp))) {
    activeTransport = new HttpTransport()
    activeMode = 'lan'
    activeLanIp = desired.lanIp
    return activeTransport
  }

  // 无 lanIp 且配对地址为私网（旧配对直连场景）：仍以 200ms 探测 health
  if (!desired.lanIp && desired.mode === 'lan') {
    try {
      const ctrl = new AbortController()
      const timer = setTimeout(() => ctrl.abort(), 200)
      const resp = await fetch(`${toHttpUrl(serverUrl)}/api/health`, { signal: ctrl.signal })
      clearTimeout(timer)
      if (resp.ok) {
        activeTransport = new HttpTransport()
        activeMode = 'lan'
        activeLanIp = null
        return activeTransport
      }
    } catch {
      // 落 relay 兜底
    }
  }

  // 公网/中继地址（或 LAN 不可达兜底）：经 WS 透传
  activeTransport = await buildRelayTransport(serverUrl, token, deviceId)
  activeMode = 'relay'
  activeLanIp = desired.lanIp || null
  return activeTransport
}

export function resetTransport() {
  if (activeTransport && activeTransport.mode === 'relay') {
    // WSTransport 内部 socket 未暴露，简单丢弃引用；下次 ensureConnected 重建
  }
  activeTransport = null
  activeMode = null
  activeLanIp = null
}

/**
 * C3：环境切换漫游重算。
 * 在 30s 轮询里调用：若期望 mode 与当前 activeMode 不一致且当前无在途流式输出，则重建传输层。
 * @param isStreaming 当前是否有进行中的流式输出（避免在途打断）
 */
export async function maybeRoam(isStreaming = false): Promise<void> {
  if (isStreaming) return
  const desired = computeDesiredMode()
  // 期望模式：若配对下发过 lanIp 且局域网可达 → 'lan'，否则 'relay'（兜底）。
  // 旧配对（无 lanIp）按配对地址私网性兜底，不可达时由下方统一回落 relay。
  const wantMode: TransportMode = desired.lanIp && (await probeLan(desired.lanIp)) ? 'lan' : 'relay'

  if (activeMode && wantMode === activeMode) return // 未变化
  // 模式变化（LAN⇔relay）→ 重建
  resetTransport()
  try {
    await ensureConnected()
  } catch {
    // 重建失败由上层 checkStatus 后续判定 online 状态
  }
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
  activeStreams++
  try {
    return await t.streamSSE(path, body, handlers, signal)
  } finally {
    activeStreams = Math.max(0, activeStreams - 1)
  }
}

/** 是否有进行中的流式输出（供漫游重算避开打断在途流）。 */
export function isStreaming(): boolean {
  return activeStreams > 0
}
