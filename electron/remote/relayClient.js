/**
 * 电脑端 relay 客户端
 *
 * 主动出站连接 relay-server（绕过 NAT/防火墙），
 * 接收手机端通过服务器中转的请求，在本地处理后推回结果。
 *
 * 工作原理：
 * 1. 电脑启动后主动连 wss://relay.luolichen.top/connect?token=xxx&role=pc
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
const { getToken } = require('./auth')

let ws = null
let reconnectTimer = null
let started = false

function startRelayClient() {
  if (!WebSocket) return
  if (started) return
  started = true

  const tokenInfo = getToken()
  if (!tokenInfo) {
    console.log('[relay] 未配对，跳过服务器中转连接')
    return
  }

  const settings = store.get('settings', {})
  const relayServer = settings.relayServer || ''
  if (!relayServer) {
    console.log('[relay] 未配置服务器地址，跳过中转连接')
    return
  }

  connect(tokenInfo.token, tokenInfo.deviceId, relayServer)
}

function connect(token, deviceId, relayServer) {
  const wsUrl = relayServer.replace(/^http/, 'ws').replace(/\/+$/, '') + '/connect'
  const url = `${wsUrl}?token=${token}&role=pc&deviceId=${encodeURIComponent(deviceId)}`

  console.log(`[relay] connecting to ${relayServer}...`)

  try {
    ws = new WebSocket(url)
  } catch (err) {
    console.error('[relay] connect failed:', err.message)
    scheduleReconnect(token, deviceId, relayServer)
    return
  }

  ws.on('open', () => {
    console.log(`[relay] connected to ${relayServer} (deviceId=${deviceId.slice(0, 8)}...)`)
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
    console.log(`[relay] disconnected (code=${code}), reconnecting in 5s...`)
    scheduleReconnect(token, deviceId, relayServer)
  })

  ws.on('error', (err) => {
    console.error('[relay] error:', err.message)
  })
}

function scheduleReconnect(token, deviceId, relayServer) {
  if (reconnectTimer) clearTimeout(reconnectTimer)
  reconnectTimer = setTimeout(() => {
    connect(token, deviceId, relayServer)
  }, 5000)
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
  if (ws) {
    ws.close()
    ws = null
  }
  started = false
  console.log('[relay] stopped')
}

module.exports = { startRelayClient, stopRelayClient }
