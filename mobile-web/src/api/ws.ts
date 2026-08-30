/**
 * 手机端经 relay 的 WebSocket 传输层（M2 服务器中转）
 *
 * - 连接：wss://<host>/connect?token=<remoteToken>&role=mobile&deviceId=<deviceId>
 * - 请求：发 { type:'http_request', data:{ path, method, body, requestId } }
 * - 响应：电脑端原路回推
 *     · http_response { requestId, status, body }    → JSON 响应
 *     · sse_chunk    { requestId, chunk }            → SSE data 行（已去 'data: ' 前缀）
 *     · sse_done     { requestId }                  → 流结束
 *     · http_error   { requestId, error }           → 电脑端处理失败
 *     · status       { event:'pc_connected'|'pc_disconnected', ... } → 对端状态变化
 * - 断线指数退避重连；重连期间在途请求会被 reject。
 * - P0-2：每个请求带超时（默认 15s），期间有消息到达会续期，避免把长流式误杀；
 *         超时则拒绝所有在途请求并触发 onStale（传输层重建）。
 * - P0-3：不再丢弃 relay 下发的 status 事件，经 onStatus 上抛（PC 离线感知）。
 */

export interface WsRequestHandlers {
  onJson?: (data: unknown) => void
  onChunk?: (chunk: string) => void
  onDone?: () => void
  onError?: (err: Error) => void
}

export interface RelayStatus {
  event?: string
  pc?: boolean
  mobile?: boolean
  [key: string]: unknown
}

interface Pending {
  handlers?: WsRequestHandlers
  resolve: () => void
  reject: (e: Error) => void
  done: boolean
  timer?: ReturnType<typeof setTimeout>
}

export class RelaySocket {
  private ws: WebSocket | null = null
  private url: string
  private token: string
  private deviceId: string
  private pending = new Map<string, Pending>()
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private closedByUser = false
  private everOpened = false
  private openResolvers: Array<() => void> = []
  private openRejecters: Array<(e: Error) => void> = []
  private backoff = 1000
  /** 首次握手超时（毫秒）。超时未建立则主动断开并重试，避免黑洞连接永久挂起（根因 1.3.3）。 */
  connectTimeoutMs = 8000
  /** 首次建连（含其快速重试）进行中；期间抑制内部退避重连，避免双路重连。 */
  private initialConnectPending = false

  /** 链路劣化（请求超时 / 断线）时由外部触发传输层重建 */
  onStale?: () => void
  /** relay 下发的 status 事件（如 pc_disconnected） */
  onStatus?: (data: RelayStatus) => void

  /** 请求超时（毫秒）。期间有消息到达会续期，避免长流式被误杀。 */
  requestTimeoutMs = 15000

  constructor(url: string, token: string, deviceId: string) {
    this.url = url
    this.token = token
    this.deviceId = deviceId
  }

  /**
   * A3：建立连接。首次握手成功 resolve；期间增加超时保护 + 首次失败快速重试一次，
   * 避免瞬时抖动 / 黑洞连接导致直接放弃或永久挂起（根因 1.3.3）。
   */
  connect(): Promise<void> {
    return this.connectWithRetry(1)
  }

  private connectWithRetry(attempt: number): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      // 已有可用 / 在建连接则直接复用其 open 事件，避免重复建连
      if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
        this.openResolvers.push(resolve)
        this.openRejecters.push(reject)
        return
      }

      let settled = false
      let timer: ReturnType<typeof setTimeout>
      const onResolve = () => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve()
      }
      const onReject = (e: Error) => {
        if (settled) return
        // 首连重试窗口：最多 4 次、间隔 700ms（合计约 3s）。
        // 覆盖两类场景：a) 瞬时抖动 / 首启延迟；b) 旧版中转（无 token_update_ack）
        // 在配对后靠断线重连重新登记新 token 的 ~3s 窗口内，手机携新 token 首连
        // 会被 4002 拒绝——此前只重试 1 次即放弃，表现为"配对成功却一直断开，
        // 刷新若干次才恢复"。新版中转有 ack 原地轮换，正常不会走到第 2 次。
        if (attempt < 4) {
          settled = true
          clearTimeout(timer)
          setTimeout(() => {
            this.connectWithRetry(attempt + 1).then(resolve, reject)
          }, 700)
          return
        }
        settled = true
        clearTimeout(timer)
        // 首次建连彻底失败：停止内部退避重连（调用方会在下次请求时重建传输层）
        this.closedByUser = true
        reject(e)
      }

      this.openResolvers.push(onResolve)
      this.openRejecters.push(onReject)
      this.initialConnectPending = true

      timer = setTimeout(() => {
        // 握手超时：仍未 open 则主动断开，随后由 onclose 触发 reject（最终落入重建）
        if (!this.everOpened && this.ws && this.ws.readyState !== WebSocket.OPEN) {
          try { this.ws.close() } catch { /* noop */ }
        }
      }, this.connectTimeoutMs)

      this.doConnect()
    })
  }

  private doConnect() {
    const wsUrl =
      `${this.url}?token=${encodeURIComponent(this.token)}` +
      `&role=mobile&deviceId=${encodeURIComponent(this.deviceId)}`
    let ws: WebSocket
    try {
      ws = new WebSocket(wsUrl)
    } catch (err) {
      this.scheduleReconnect()
      return
    }
    this.ws = ws

    ws.onopen = () => {
      this.everOpened = true
      this.initialConnectPending = false
      this.backoff = 1000
      const rs = this.openResolvers.splice(0)
      rs.forEach((r) => r())
    }

    ws.onmessage = (ev) => this.onMessage(typeof ev.data === 'string' ? ev.data : '')

    ws.onclose = () => {
      if (!this.everOpened) {
        const rj = this.openRejecters.splice(0)
        rj.forEach((r) => r(new Error('中转服务器连接失败')))
      }
      // 首次建连进行中不触发内部退避重连（由 connect 自身的超时 / 快速重试负责），避免双路重连
      if (!this.closedByUser && !this.initialConnectPending) this.scheduleReconnect()
      this.failPending(new Error('中转连接断开'))
    }

    ws.onerror = () => {
      // 随后会触发 onclose
    }
  }

  private scheduleReconnect() {
    if (this.closedByUser || this.reconnectTimer) return
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      this.backoff = Math.min(this.backoff * 2, 30000)
      this.doConnect()
    }, this.backoff)
  }

  private onMessage(raw: string) {
    let msg: { type?: string; data?: { requestId?: string; chunk?: string; body?: unknown; error?: string } }
    try {
      msg = JSON.parse(raw)
    } catch {
      return
    }
    if (msg.type === 'ping') {
      this.sendRaw({ type: 'pong' })
      return
    }
    // P0-3：不再丢弃 status 事件，上抛给上层（PC 离线感知）
    if (msg.type === 'status') {
      this.onStatus?.(msg.data || {})
      return
    }

    const data = msg.data
    if (!data) return
    const rid = data.requestId
    if (!rid) return
    const p = this.pending.get(rid)
    if (!p) return

    // 收到该请求的任何消息 → 续期超时（避免长流式被 15s 误杀）
    this.renewTimer(p)

    if (msg.type === 'http_response') {
      p.handlers?.onJson?.(data.body)
      this.finish(p)
    } else if (msg.type === 'sse_chunk') {
      p.handlers?.onChunk?.(data.chunk || '')
    } else if (msg.type === 'sse_done') {
      p.handlers?.onDone?.()
      this.finish(p)
    } else if (msg.type === 'http_error') {
      p.handlers?.onError?.(new Error(data.error || '电脑端处理失败'))
      this.finish(p)
    }
  }

  /** 为该请求重新设定超时；只要链路持续有消息，就不会被判定为超时 */
  private renewTimer(p: Pending) {
    if (p.timer) clearTimeout(p.timer)
    p.timer = setTimeout(() => {
      // 超时：链路劣化，拒绝所有在途请求并触发传输层重建
      this.failPending(new Error('中转响应超时'))
      this.close()
      this.onStale?.()
    }, this.requestTimeoutMs)
  }

  private finish(p: Pending) {
    if (p.done) return
    p.done = true
    if (p.timer) clearTimeout(p.timer)
    p.resolve()
  }

  private failPending(err: Error) {
    for (const p of this.pending.values()) {
      if (!p.done) {
        p.done = true
        if (p.timer) clearTimeout(p.timer)
        p.reject(err)
      }
    }
    this.pending.clear()
  }

  /** 发起一次请求；resolve 于响应完成（http_response / sse_done）或 reject 于错误/断开/超时 */
  request(method: string, path: string, body: unknown, handlers?: WsRequestHandlers): Promise<void> {
    return new Promise((resolve, reject) => {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
        reject(new Error('中转连接未建立'))
        return
      }
      const requestId =
        Math.random().toString(36).slice(2) + Date.now().toString(36) + Math.random().toString(36).slice(2)
      const timer = setTimeout(() => {
        // 超时：链路劣化，拒绝所有在途请求并触发重建
        this.failPending(new Error('中转响应超时'))
        this.close()
        this.onStale?.()
      }, this.requestTimeoutMs)
      this.pending.set(requestId, { handlers, resolve, reject, done: false, timer })
      this.sendRaw({ type: 'http_request', data: { path, method, body, requestId } })
    })
  }

  private sendRaw(obj: unknown) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(obj))
    }
  }

  isOpen(): boolean {
    return !!this.ws && this.ws.readyState === WebSocket.OPEN
  }

  close() {
    this.closedByUser = true
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
    // 清理所有在途请求的计时器，避免泄漏
    for (const p of this.pending.values()) {
      if (p.timer) clearTimeout(p.timer)
    }
    if (this.ws) this.ws.close()
  }
}
