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
 * - 断线指数退避重连；重连期间在途请求会被 reject。
 */

export interface WsRequestHandlers {
  onJson?: (data: unknown) => void
  onChunk?: (chunk: string) => void
  onDone?: () => void
  onError?: (err: Error) => void
}

interface Pending {
  handlers?: WsRequestHandlers
  resolve: () => void
  reject: (e: Error) => void
  done: boolean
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

  constructor(url: string, token: string, deviceId: string) {
    this.url = url
    this.token = token
    this.deviceId = deviceId
  }

  /** 建立连接；首次握手成功 resolve，首次失败 reject */
  connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.openResolvers.push(resolve)
      this.openRejecters.push(reject)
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
      if (!this.closedByUser) this.scheduleReconnect()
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
    if (msg.type === 'status') return

    const data = msg.data
    if (!data) return
    const rid = data.requestId
    if (!rid) return
    const p = this.pending.get(rid)
    if (!p) return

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

  private finish(p: Pending) {
    if (p.done) return
    p.done = true
    p.resolve()
  }

  private failPending(err: Error) {
    for (const p of this.pending.values()) {
      if (!p.done) {
        p.done = true
        p.reject(err)
      }
    }
    this.pending.clear()
  }

  /** 发起一次请求；resolve 于响应完成（http_response / sse_done）或 reject 于错误/断开 */
  request(method: string, path: string, body: unknown, handlers?: WsRequestHandlers): Promise<void> {
    return new Promise((resolve, reject) => {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
        reject(new Error('中转连接未建立'))
        return
      }
      const requestId =
        Math.random().toString(36).slice(2) + Date.now().toString(36) + Math.random().toString(36).slice(2)
      this.pending.set(requestId, { handlers, resolve, reject, done: false })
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
    if (this.ws) this.ws.close()
  }
}
