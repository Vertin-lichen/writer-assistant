/**
 * relay-server · 作家助手远程中转服务
 *
 * 功能：
 * 1. WebSocket 中转：手机 ↔ 服务器 ↔ 电脑，纯透传不存业务数据
 * 2. 配对鉴权：电脑端生成配对码 → 手机扫码 → 服务器下发 Token
 * 3. 消息缓冲：每会话保留 100 条 10 分钟，支持断线重连续传
 * 4. 心跳保活：30 秒 ping/pong，60 秒无响应判定断开
 *
 * 部署：见 README.md
 */

const http = require('http')
const crypto = require('crypto')
const { WebSocketServer } = require('ws')

const config = require('./config')

// ===== 状态管理 =====

// deviceId → { pc: WebSocket|null, mobile: WebSocket|null, buffer: [], seqCounter: number, lastSeen: number }
const connections = new Map()

// token → { deviceId, expiresAt }
const tokens = new Map()

// pairCode → { deviceId, expiresAt, attempts }
const pairCodes = new Map()

// ===== 日志 =====

function log(level, msg) {
  const levels = { debug: 0, info: 1, warn: 2, error: 3 }
  if (levels[level] >= levels[config.logLevel || 'info']) {
    const ts = new Date().toISOString()
    console.log(`[${ts}] [${level.toUpperCase()}] ${msg}`)
  }
}

// ===== Token 管理 =====

function generateToken() {
  return crypto.randomBytes(32).toString('hex')
}

function issueToken(deviceId) {
  const token = generateToken()
  tokens.set(token, { deviceId, expiresAt: Date.now() + config.tokenTTL })
  log('info', `Token issued for device ${deviceId.slice(0, 8)}`)
  return token
}

function validateToken(token) {
  const entry = tokens.get(token)
  if (!entry) return null
  if (Date.now() > entry.expiresAt) {
    tokens.delete(token)
    return null
  }
  return entry.deviceId
}

function revokeToken(token) {
  tokens.delete(token)
  log('info', 'Token revoked')
}

// ===== 配对码管理 =====

function generatePairCode(deviceId) {
  // 清除旧配对码
  for (const [code, entry] of pairCodes.entries()) {
    if (entry.deviceId === deviceId) pairCodes.delete(code)
  }

  const code = String(Math.floor(100000 + crypto.randomInt(900000)))
  pairCodes.set(code, {
    deviceId,
    expiresAt: Date.now() + 10 * 60 * 1000, // 10 分钟
    attempts: 0,
  })
  log('info', `Pair code generated for device ${deviceId.slice(0, 8)}: ${code}`)
  return code
}

function consumePairCode(code) {
  const entry = pairCodes.get(code)
  if (!entry) return null
  if (Date.now() > entry.expiresAt) {
    pairCodes.delete(code)
    return null
  }
  if (entry.attempts >= 5) {
    pairCodes.delete(code)
    return null
  }
  pairCodes.delete(code)
  return entry.deviceId
}

// ===== 连接管理 =====

function getOrCreateConnection(deviceId) {
  if (!connections.has(deviceId)) {
    connections.set(deviceId, {
      pc: null,
      mobile: null,
      buffer: [],
      seqCounter: 0,
      lastSeen: Date.now(),
    })
  }
  return connections.get(deviceId)
}

function routeMessage(fromDeviceId, fromRole, message) {
  const conn = connections.get(fromDeviceId)
  if (!conn) return

  // 分配序号
  conn.seqCounter++
  message.seq = conn.seqCounter

  // 写入缓冲
  conn.buffer.push(message)
  if (conn.buffer.length > config.bufferSize) {
    conn.buffer.shift()
  }

  // 路由到对端
  const target = fromRole === 'pc' ? conn.mobile : conn.pc
  if (target && target.readyState === 1) { // OPEN
    target.send(JSON.stringify(message))
    log('debug', `Routed msg seq=${message.seq} to ${fromRole === 'pc' ? 'mobile' : 'pc'}`)
  } else {
    log('debug', `Target not connected, buffered msg seq=${message.seq}`)
  }
}

function replayMessages(deviceId, fromSeq, ws) {
  const conn = connections.get(deviceId)
  if (!conn) return

  const missed = conn.buffer.filter((m) => m.seq > fromSeq)
  for (const msg of missed) {
    ws.send(JSON.stringify(msg))
  }
  log('info', `Replayed ${missed.length} messages for device ${deviceId.slice(0, 8)}`)
}

// 清理过期缓冲
setInterval(() => {
  const now = Date.now()
  for (const [deviceId, conn] of connections.entries()) {
    // 清理过期缓冲
    conn.buffer = conn.buffer.filter((m) => now - (m.timestamp || 0) < config.bufferTTL)
    // 清理无连接的设备
    if (!conn.pc && !conn.mobile && now - conn.lastSeen > config.bufferTTL) {
      connections.delete(deviceId)
      log('debug', `Cleaned up idle connection ${deviceId.slice(0, 8)}`)
    }
  }
}, 60 * 1000)

// ===== 心跳 =====

setInterval(() => {
  const now = Date.now()
  for (const [deviceId, conn] of connections.entries()) {
    for (const [role, ws] of [['pc', conn.pc], ['mobile', conn.mobile]]) {
      if (ws && ws.readyState === 1) {
        if (now - conn.lastSeen > config.heartbeatTimeout) {
          log('warn', `Heartbeat timeout for ${role} of ${deviceId.slice(0, 8)}`)
          ws.terminate()
        } else {
          ws.send(JSON.stringify({ type: 'ping', timestamp: now }))
        }
      }
    }
  }
}, 30 * 1000)

// ===== HTTP Server（配对 API + 健康检查）=====

const server = http.createServer((req, res) => {
  // CORS
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization')

  if (req.method === 'OPTIONS') {
    res.writeHead(204)
    res.end()
    return
  }

  const url = new URL(req.url, `http://localhost:${config.port}`)
  const pathname = url.pathname

  // 健康检查
  if (req.method === 'GET' && pathname === '/api/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({
      ok: true,
      service: 'writer-assistant-relay',
      version: '1.0',
      connections: connections.size,
      uptime: process.uptime(),
    }))
    return
  }

  // 配对端点
  if (req.method === 'POST' && pathname === '/api/pair') {
    let body = ''
    req.on('data', (chunk) => { body += chunk })
    req.on('end', () => {
      try {
        const { code } = JSON.parse(body)
        const deviceId = consumePairCode(code)
        if (!deviceId) {
          res.writeHead(401, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ error: '配对码无效或已过期' }))
          return
        }
        const token = issueToken(deviceId)
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ token, deviceId, expiresIn: config.tokenTTL / 1000 }))
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: '请求格式错误' }))
      }
    })
    return
  }

  // 生成配对码（电脑端调用，需要已验证的 Token）
  if (req.method === 'POST' && pathname === '/api/pair/generate') {
    const auth = req.headers['authorization'] || ''
    const token = auth.startsWith('Bearer ') ? auth.slice(7) : null
    const deviceId = token ? validateToken(token) : null
    if (!deviceId) {
      res.writeHead(401, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: '未授权' }))
      return
    }
    const code = generatePairCode(deviceId)
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ code, expiresAt: Date.now() + 10 * 60 * 1000 }))
    return
  }

  res.writeHead(404, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify({ error: `未知端点: ${pathname}` }))
})

// ===== WebSocket Server（消息中转）=====

const wss = new WebSocketServer({ server, path: '/connect' })

wss.on('connection', (ws, req) => {
  const url = new URL(req.url, `http://localhost:${config.port}`)
  const token = url.searchParams.get('token')
  const role = url.searchParams.get('role') // 'pc' or 'mobile'

  if (!token || !role) {
    ws.close(4001, '缺少 token 或 role')
    return
  }

  const deviceId = validateToken(token)
  if (!deviceId) {
    ws.close(4002, 'Token 无效')
    return
  }

  const conn = getOrCreateConnection(deviceId)
  conn.lastSeen = Date.now()

  // 注册连接
  if (role === 'pc') {
    if (conn.pc) conn.pc.terminate() // 踢掉旧连接
    conn.pc = ws
  } else {
    if (conn.mobile) conn.mobile.terminate()
    conn.mobile = ws
  }

  log('info', `${role.toUpperCase()} connected: device=${deviceId.slice(0, 8)}, pc=${!!conn.pc}, mobile=${!!conn.mobile}`)

  // 通知对端
  const notify = { type: 'status', data: { event: `${role}_connected`, pc: !!conn.pc, mobile: !!conn.mobile }, timestamp: Date.now() }
  const target = role === 'pc' ? conn.mobile : conn.pc
  if (target && target.readyState === 1) {
    target.send(JSON.stringify(notify))
  }

  ws.on('message', (raw) => {
    conn.lastSeen = Date.now()
    try {
      const msg = JSON.parse(raw.toString())

      // pong 心跳响应
      if (msg.type === 'pong') return

      // replay 请求
      if (msg.type === 'replay_req') {
        replayMessages(deviceId, msg.fromSeq || 0, ws)
        return
      }

      // 路由消息到对端
      routeMessage(deviceId, role, msg)
    } catch (err) {
      log('warn', `Message parse error: ${err.message}`)
    }
  })

  ws.on('close', () => {
    if (role === 'pc' && conn.pc === ws) conn.pc = null
    if (role === 'mobile' && conn.mobile === ws) conn.mobile = null
    log('info', `${role.toUpperCase()} disconnected: device=${deviceId.slice(0, 8)}, pc=${!!conn.pc}, mobile=${!!conn.mobile}`)

    // 通知对端
    const notify = { type: 'status', data: { event: `${role}_disconnected`, pc: !!conn.pc, mobile: !!conn.mobile }, timestamp: Date.now() }
    const target = role === 'pc' ? conn.mobile : conn.pc
    if (target && target.readyState === 1) {
      target.send(JSON.stringify(notify))
    }
  })

  ws.on('error', (err) => {
    log('error', `WS error: ${err.message}`)
  })
})

// ===== 启动 =====

server.listen(config.port, () => {
  log('info', `relay-server listening on port ${config.port}`)
  log('info', `WebSocket endpoint: ws://localhost:${config.port}/connect`)
  log('info', `Health check: http://localhost:${config.port}/api/health`)
})

process.on('SIGTERM', () => {
  log('info', 'Shutting down...')
  server.close()
  process.exit(0)
})
