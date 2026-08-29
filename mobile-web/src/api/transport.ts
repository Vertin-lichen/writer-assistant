/**
 * 传输层门面（M1 局域网直连 + M2 服务器中转 自动切换）
 *
 * 视图层只调用本文件的 get / post / streamSSE，无需关心底层是 HTTP 还是 WS。
 * 链路选择规则（按"配对时填写的服务器地址"判断）：
 *   - 私有地址（192.168.x / 10.x / 172.16-31.x / localhost）→ 局域网直连（HTTP），
 *     先以 200ms 超时探测 /api/health，通则用 HttpTransport。
 *   - 公网/中继地址（如 https://relay.example.com）→ 经中继 WS 透传（WSTransport）。
 *
 * 说明：配对时同时保存「配对地址 + lanIp + 中转地址(relayUrl)」。
 * 在家 lanIp 可达走 M1 直连；离家 lanIp 不可达走 M2 中继（优先配对时下发的
 * relayUrl —— 在家扫局域网码配对时 serverUrl 是内网地址，离家后必须切中转）。
 */

import {
  get as httpGet,
  post as httpPost,
  getToken,
  getServerUrl,
  getDeviceId,
  getLanIp,
  getRelayUrl,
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

let ensureLock: Promise<Transport> | null = null

/**
 * A1：并发单例锁 —— 任意时刻只允许一个建连流程在进行。
 * 多个视图 / 30s 轮询并发触发 ensureConnected 时，复用同一个 in-flight Promise，
 * 避免重复创建 WebSocket / 重复探测造成的连接风暴（根因 1.3.1）。
 */
export async function ensureConnected(): Promise<Transport> {
  if (activeTransport) return activeTransport
  if (ensureLock) return ensureLock

  ensureLock = (async () => {
    try {
      const serverUrl = getServerUrl()
      const token = getToken()
      const deviceId = getDeviceId()
      if (!serverUrl) throw new Error('未配置服务器地址')
      if (!token) throw new Error('未配对，请先配对连接')
      if (!deviceId) throw new Error('缺少 deviceId，请重新配对')

      const desired = computeDesiredMode()

      // C2：LAN 优先（若配对下发过 lanIp）
      if (desired.lanIp && (await probeLan(desired.lanIp))) {
        const t = new HttpTransport()
        activeTransport = t
        activeMode = 'lan'
        activeLanIp = desired.lanIp
        return t
      }

      // 无 lanIp 且配对地址为私网（旧配对直连场景）：仍以 200ms 探测 health
      if (!desired.lanIp && desired.mode === 'lan') {
        try {
          const ctrl = new AbortController()
          const timer = setTimeout(() => ctrl.abort(), 200)
          const resp = await fetch(`${toHttpUrl(serverUrl)}/api/health`, { signal: ctrl.signal })
          clearTimeout(timer)
          if (resp.ok) {
            const t = new HttpTransport()
            activeTransport = t
            activeMode = 'lan'
            activeLanIp = null
            return t
          }
        } catch {
          // 落 relay 兜底
        }
      }

      // 公网/中继地址（或 LAN 不可达兜底）：经 WS 透传
      // P3：优先配对时下发的中转地址 —— 在家扫局域网码配对时 serverUrl 是内网地址，
      // 离家后 LAN 不可达，必须改走中转（旧配对无 relayUrl 时向后兼容用 serverUrl）
      const relayBase = getRelayUrl() || serverUrl
      const t = await buildRelayTransport(relayBase, token, deviceId)
      activeTransport = t
      activeMode = 'relay'
      activeLanIp = desired.lanIp || null
      return t
    } finally {
      // 无论成功或失败都解除锁：失败则下次调用可重试，成功则 activeTransport 已就绪走快速路径
      ensureLock = null
    }
  })()

  return ensureLock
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
// A2：漫游抖动抑制 —— 期望模式需连续保持 ROAM_DEBOUNCE_MS 才真正重建传输层，
// 抑制 LAN⇔relay 链路抖动造成的反复 close/connect 风暴（根因 1.3.1 关联）。
let roamPendingMode: TransportMode | null = null
let roamSettleTimer: ReturnType<typeof setTimeout> | null = null
const ROAM_DEBOUNCE_MS = 2000

export async function maybeRoam(isStreaming = false): Promise<void> {
  if (isStreaming) return
  const desired = computeDesiredMode()
  // 期望模式：若配对下发过 lanIp 且局域网可达 → 'lan'，否则 'relay'（兜底）。
  const wantMode: TransportMode = desired.lanIp && (await probeLan(desired.lanIp)) ? 'lan' : 'relay'

  // 当前已稳定匹配：清除任何待定的切换，避免无谓重建
  if (activeMode && wantMode === activeMode) {
    roamPendingMode = null
    if (roamSettleTimer) { clearTimeout(roamSettleTimer); roamSettleTimer = null }
    return
  }

  // 尚未稳定：若与上次待定模式一致，说明仍在等待稳定窗口，不重复排期
  if (roamPendingMode === wantMode) return
  roamPendingMode = wantMode
  if (roamSettleTimer) clearTimeout(roamSettleTimer)
  roamSettleTimer = setTimeout(async () => {
    roamSettleTimer = null
    roamPendingMode = null
    // 窗口到期再次确认仍不匹配才重建（期间若恢复则不动作）
    const now = computeDesiredMode()
    const confirm: TransportMode = now.lanIp && (await probeLan(now.lanIp)) ? 'lan' : 'relay'
    if (activeMode === confirm) return
    resetTransport()
    ensureConnected().catch(() => {
      // 重建失败由上层 checkStatus 后续判定 online 状态
    })
  }, ROAM_DEBOUNCE_MS)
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
