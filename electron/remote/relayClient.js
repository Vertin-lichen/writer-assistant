/**
 * 电脑端 relay 客户端
 *
 * 主动出站连接 relay-server（绕过 NAT/防火墙），
 * 接收手机端通过服务器中转的请求，在本地处理后推回结果。
 *
 * 工作原理：
 * 1. 电脑启动后主动连 wss://relay.example.com/connect?token=xxx&role=pc
 *    （未配对时以 unpaired-<deviceId> 占位 token 连接，保证手机可经中转发起首次配对）
 * 2. 手机端也连服务器（role=mobile）
 * 3. 手机发 http_request → 服务器中转 → 电脑端本地 fetch → SSE/JSON 通过 WS 推回
 *
 * 依赖：ws 包（npm install ws）
 */

let WebSocket = null
try {
  WebSocket = require('ws')
} catch {
  console.warn('[relay] ws 包未安装，远程中转功能不可用。请运行 npm install ws')
}

const { store } = require('../store')
const { getToken, ensureDeviceId } = require('./auth')

let ws = null
let reconnectTimer = null
let tokenAckTimer = null
let started = false

function startRelayClient() {
  if (!WebSocket) return
  if (started) return
  started = true
  connect()
}

/**
 * 读取当前配置（token / 中转地址）。每次连接都现读，配对轮换 token、改地址后无需重启应用。
 *
 * 未配对时以占位 token 连接（而非跳过）：中转配对必须由"已连接的电脑"处理，
 * 若未配对就不连接，全新电脑的首次远程配对会陷入"配对需在线、在线需配对"的死锁
 * （表现为手机端永远报"电脑离线"）。relay 对 role=pc 无条件登记；
 * 配对成功后 notifyTokenRotated 会把正式 token 同步上去替换占位登记。
 */
function readConnectConfig() {
  const settings = store.get('settings', {}) || {}
  const relayServer = (settings.relayServer || '').trim()
  if (!relayServer) return null
  const tokenInfo = getToken()
  if (tokenInfo) return { token: tokenInfo.token, deviceId: tokenInfo.deviceId, relayServer }
  const deviceId = ensureDeviceId()
  return { token: `unpaired-${deviceId.slice(0, 8)}`, deviceId, relayServer, unpaired: true }
}

function connect() {
  if (!started) return
  const cfg = readConnectConfig()
  if (!cfg) {
    console.log('[relay] 未配置服务器地址，暂不连接（保存中转地址后自动连接）')
    return
  }
  const { token, deviceId, relayServer } = cfg
  const wsUrl = relayServer.replace(/^http/, 'ws').replace(/\/+$/, '') + '/connect'
  const url = `${wsUrl}?token=${encodeURIComponent(token)}&role=pc&deviceId=${encodeURIComponent(deviceId)}`

  console.log(`[relay] connecting to ${relayServer}${cfg.unpaired ? ' (未配对，占位身份供手机远程配对)' : ''}...`)

  try {
    ws = new WebSocket(url)
  } catch (err) {
    console.error('[relay] connect failed:', err.message)
    scheduleReconnect()
    return
  }
  // 捕获本次连接实例：close 时若已被更新的连接替换（或主动 stop），不再触发重连
  const sock = ws

  ws.on('open', () => {
    console.log(`[relay] connected to ${relayServer} (deviceId=${deviceId.slice(0, 8)}...)`)
    // 建连期间 token 被轮换（如恰好此时完成配对）：开后立即同步最新 token
    const current = getToken()
    if (current && current.token !== token) {
      sendTokenUpdate(current.token)
      console.log('[relay] token 已在建连期间轮换，已通知服务器更新')
    }
  })

  ws.on('message', async (raw) => {
    let msg
    try {
      msg = JSON.parse(raw.toString())
    } catch {
      return
    }

    // 心跳响应
    if (msg.type === 'ping') {
      ws.send(JSON.stringify({ type: 'pong' }))
      return
    }

    // token 轮换确认（新版 relay 回执；旧版不回，由 3s 兜底重连处理）
    if (msg.type === 'token_update_ack') {
      if (tokenAckTimer) {
        clearTimeout(tokenAckTimer)
        tokenAckTimer = null
      }
      console.log('[relay] 服务器已确认新 token')
      return
    }

    // 状态通知
    if (msg.type === 'status') {
      console.log('[relay] status:', JSON.stringify(msg.data))
      return
    }

    // 远程 HTTP 请求（手机端通过服务器中转）
    if (msg.type === 'http_request') {
      await handleRemoteRequest(msg)
    }
  })

  ws.on('close', (code, reason) => {
    if (sock !== ws) return // 已被新连接替换或已主动 stop，忽略旧连接的关闭事件
    if (tokenAckTimer) {
      clearTimeout(tokenAckTimer)
      tokenAckTimer = null
    }
    console.log(`[relay] disconnected (code=${code}), reconnecting in 5s...`)
    scheduleReconnect()
  })

  ws.on('error', (err) => {
    console.error('[relay] error:', err.message)
  })
}

function scheduleReconnect() {
  if (reconnectTimer) clearTimeout(reconnectTimer)
  reconnectTimer = setTimeout(connect, 5000)
}

/**
 * 发送 token 轮换，并等待服务器确认（token_update_ack，新版 relay 支持）。
 * 3 秒未确认（旧版服务器不认识该消息）则断开重连、以新 token 重新登记——
 * 保证对未升级的旧版 relay 也正确生效，只是多一次断线重连。
 */
function sendTokenUpdate(token) {
  wsSend({ type: 'token_update', token })
  if (tokenAckTimer) clearTimeout(tokenAckTimer)
  tokenAckTimer = setTimeout(() => {
    tokenAckTimer = null
    console.log('[relay] token_update 未获服务器确认（可能为旧版），重连以新 token 重新登记')
    forceReconnect()
  }, 3000)
}

/** 立即断开当前连接并用最新配置重连（token 轮换兜底 / 地址变更共用） */
function forceReconnect() {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer)
    reconnectTimer = null
  }
  if (tokenAckTimer) {
    clearTimeout(tokenAckTimer)
    tokenAckTimer = null
  }
  const old = ws
  ws = null
  if (old) {
    old.removeAllListeners()
    old.on('error', () => {}) // 避免 terminate 触发未处理错误事件
    try { old.terminate() } catch { /* noop */ }
  }
  connect()
}

/**
 * token 轮换通知：配对成功后由本地 server 的 /api/pair 调用。
 * 必须在配对响应回传给手机【之前】调用 —— token_update 与 http_response 走同一条
 * WS（TCP 有序），保证手机拿到新 token 去连服务器时，服务器侧登记的已是新 token，
 * 消除"配对成功但连接被 4002 拒绝"的窗口。
 */
function notifyTokenRotated() {
  if (!WebSocket) return
  // 撤销配对后重新配对等场景：恢复运行生命周期
  if (!started) started = true
  const cfg = readConnectConfig()
  if (!cfg) return

  if (ws && ws.readyState === 1) {
    // 已在线：原地同步新 token，免断线重连（3s 未获确认自动兜底重连）
    sendTokenUpdate(cfg.token)
    console.log('[relay] token 已轮换，已通知服务器更新')
  } else if (ws && ws.readyState === WebSocket.CONNECTING) {
    // 在建连：open 后会比对并补发 token_update，无需处理
  } else {
    // 未连接：现在带新 token 连接
    connect()
  }
}

/** 重启中转连接（中转服务器地址变更后免重启应用生效） */
function restartRelayClient() {
  stopRelayClient()
  startRelayClient()
}

/**
 * 处理远程 HTTP 请求
 * 手机端发 { type: 'http_request', data: { path, method, body, requestId } }
 * 电脑端本地 fetch → 响应通过 WS 推回
 */
async function handleRemoteRequest(msg) {
  const { path, method, body, requestId } = msg.data
  const tokenInfo = getToken()

  try {
    const resp = await fetch(`http://localhost:17530${path}`, {
      method: method || 'GET',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': tokenInfo ? `Bearer ${tokenInfo.token}` : '',
      },
      body: body ? JSON.stringify(body) : undefined,
    })

    const contentType = resp.headers.get('content-type') || ''

    if (contentType.includes('text/event-stream')) {
      // SSE 流 → 逐条 WS 消息推回
      const reader = resp.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''

      while (true) {
        const { done, value } = await reader.read()
        if (done) break

        buffer += decoder.decode(value, { stream: true })
        const lines = buffer.split('\n')
        buffer = lines.pop() || ''

        for (const line of lines) {
          if (line.startsWith('data: ')) {
            wsSend({ type: 'sse_chunk', data: { requestId, chunk: line.slice(6) } })
          }
        }
      }
      wsSend({ type: 'sse_done', data: { requestId } })
    } else {
      // JSON 响应
      const data = await resp.json()
      wsSend({ type: 'http_response', data: { requestId, status: resp.status, body: data } })
    }
  } catch (err) {
    wsSend({ type: 'http_error', data: { requestId, error: err.message } })
  }
}

function wsSend(msg) {
  if (ws && ws.readyState === 1) {
    ws.send(JSON.stringify(msg))
  }
}

function stopRelayClient() {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer)
    reconnectTimer = null
  }
  if (tokenAckTimer) {
    clearTimeout(tokenAckTimer)
    tokenAckTimer = null
  }
  if (ws) {
    ws.close()
    ws = null
  }
  started = false
  console.log('[relay] stopped')
}

module.exports = { startRelayClient, stopRelayClient, restartRelayClient, notifyTokenRotated }
