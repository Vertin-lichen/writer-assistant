/**
 * relay-server · 作家助手远程中转服务
 *
 * 架构（v2 · 单权威配对）：
 * - 电脑端是 Token 的唯一权威：它的 remoteToken（electron-store 持久化）即唯一凭据。
 * - 本服务【不再自签 token / 不再自管配对码】。
 * - 配对：手机 POST /api/pair {code} → 本服务把请求经 WS 转发给已连的电脑 →
 *        电脑本地校验配对码并下发自己的 remoteToken + deviceId → 本服务回写 HTTPS 响应。
 * - 连接鉴权：role=pc 信任并登记其出示的 token(=remoteToken)；role=mobile 必须出示
 *        与电脑一致的 token（来自 /api/pair 下发），否则 4002。
 * - 业务透传：手机经 WS 发 http_request → 路由到电脑 → 电脑本地执行并以
 *        http_response / sse_chunk / sse_done 原路回推；本服务只转发，不存业务数据。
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

// deviceId → token（电脑 WS 接入时登记；电脑出示的 remoteToken 即权威凭据）
const pcTokens = new Map()

// deviceId → WebSocket（当前在线的电脑连接，用于转发配对请求）
const pcSockets = new Map()

// requestId → { res, timer }（HTTPS→WS→HTTPS 的配对回程关联）
const pendingHttp = new Map()

// pairHits: /api/pair 限流记录表（20260829 服务器侧热修，回填入仓库）
const pairHits = new Map()

// ===== 日志 =====

function log(level, msg) {
  const levels = { debug: 0, info: 1, warn: 2, error: 3 }
  if (levels[level] >= levels[config.logLevel || 'info']) {
    const ts = new Date().toISOString()
    console.log(`[${ts}] [${level.toUpperCase()}] ${msg}`)
  }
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
    // P0-4：目标（PC）不在时，不让手机请求永久挂起
    // 手机 → PC 的 http_request 若 PC 缺席，立即回 503（电脑离线），手机侧 15s 超时也会兜底。
    // 这样手机"状态绿但取不到数据"的假连接窗口被压缩到秒级。
    if (fromRole === 'mobile' && message.type === 'http_request' && message.data && message.data.requestId) {
      const rid = message.data.requestId
      const mobile = conn.mobile
      if (mobile && mobile.readyState === 1) {
        mobile.send(JSON.stringify({
          type: 'http_error',
          data: { requestId: rid, error: '电脑离线，无法处理请求（请确认电脑端作家助手已启动）' },
        }))
        log('info', `Mobile request ${rid.slice(0, 8)} rejected: PC not connected`)
      }
      // 该请求无需缓冲（不会再有 PC 消费它），从缓冲移除避免重放
      conn.buffer = conn.buffer.filter((m) => m !== message)
    } else {
      log('debug', `Target not connected, buffered msg seq=${message.seq}`)
    }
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

// ===== HTTPS→WS 配对回程 =====

function handlePendingHttp(msg) {
  const { requestId } = msg.data
  const entry = pendingHttp.get(requestId)
  if (!entry) return
  clearTimeout(entry.timer)
  pendingHttp.delete(requestId)

  const res = entry.res
  if (res.writableEnded) return

  if (msg.type === 'http_response') {
    res.writeHead(msg.data.status || 200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(msg.data.body))
  } else if (msg.type === 'sse_chunk') {
    res.write(`data: ${msg.data.chunk}\n\n`)
  } else if (msg.type === 'sse_done') {
    res.end()
  } else if (msg.type === 'http_error') {
    res.writeHead(502, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ error: msg.data.error || '电脑端处理失败' }))
  }
}

// ===== HTTP Server（配对转发 + 健康检查）=====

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

  // 健康检查（返回 relay 自身状态）
  if (req.method === 'GET' && pathname === '/api/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({
      ok: true,
      service: 'writer-assistant-relay',
      version: '2.0',
      pcConnected: pcSockets.size,
      connections: connections.size,
      uptime: process.uptime(),
    }))
    return
  }

  // 配对端点：转发到电脑本地 server（不再自签 token）
  // 手机 POST { code } → 本服务经 WS 转发给电脑 → 电脑校验码并下发 { token, deviceId }
  if (req.method === 'POST' && pathname === '/api/pair') {
    let body = ''
    req.on('data', (chunk) => { body += chunk })
    req.on('end', () => {
      try {
        const { code } = JSON.parse(body)

        // rateLimit20260829: /api/pair 每 IP 每分钟限 10 次，超限 429
        const pairIp = req.headers['x-real-ip'] || req.socket.remoteAddress || 'unknown';
        const nowMs = Date.now();
        const hits = (pairHits.get(pairIp) || []).filter((t) => nowMs - t < 60000);
        if (hits.length >= 10) {
          res.writeHead(429, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: '请求过于频繁，请稍后再试' }));
          return;
        }
        hits.push(nowMs);
        pairHits.set(pairIp, hits);
        if (pairHits.size > 10000) pairHits.clear();

        // 找到已连接的电脑（单设备即唯一 pc）
        let targetWs = null
        for (const ws of pcSockets.values()) {
          if (ws.readyState === 1) { targetWs = ws; break }
        }
        if (!targetWs) {
          res.writeHead(503, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ error: `电脑离线，无法配对（当前中转在线电脑数：${pcSockets.size}；请确认电脑端作家助手已启动、中转地址已保存）` }))
          return
        }

        const requestId = crypto.randomBytes(16).toString('hex')
        const timer = setTimeout(() => {
          if (pendingHttp.has(requestId)) {
            pendingHttp.delete(requestId)
            if (!res.writableEnded) {
              res.writeHead(504, { 'Content-Type': 'application/json' })
              res.end(JSON.stringify({ error: '配对超时（电脑端未响应）' }))
            }
          }
        }, 30000)
        pendingHttp.set(requestId, { res, timer })

        // cap20260829: 挂起配对请求上限 50，防内存 DoS
        if (pendingHttp.size >= 50) {
          clearTimeout(timer);
          pendingHttp.delete(requestId);
          res.writeHead(503, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: '服务繁忙，请稍后再试' }));
          return;
        }

        targetWs.send(JSON.stringify({
          type: 'http_request',
          data: { path: '/api/pair', method: 'POST', body: { code }, requestId },
        }))
        log('info', `Forwarded /api/pair to PC (requestId=${requestId.slice(0, 8)})`)
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: '请求格式错误' }))
      }
    })
    return
  }

  res.writeHead(404, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify({ error: `未知端点: ${pathname}` }))
})

// ===== WebSocket Server（消息中转 + 配对回程）=====

const wss = new WebSocketServer({ server, path: '/connect' })

wss.on('connection', (ws, req) => {
  const url = new URL(req.url, `http://localhost:${config.port}`)
  const token = url.searchParams.get('token')
  const role = url.searchParams.get('role') // 'pc' or 'mobile'
  const deviceId = url.searchParams.get('deviceId')

  if (!token || !role) {
    ws.close(4001, '缺少 token 或 role')
    return
  }

  // ---- 电脑端：信任其出示的 token（= remoteToken），登记为权威 ----
  if (role === 'pc') {
    if (!deviceId) {
      ws.close(4003, '缺少 deviceId')
      return
    }
    pcTokens.set(deviceId, token)
    pcSockets.set(deviceId, ws)

    const conn = getOrCreateConnection(deviceId)
    conn.lastSeen = Date.now()
    if (conn.pc) conn.pc.terminate() // 踢掉旧连接
    conn.pc = ws
    conn.deviceId = deviceId

    log('info', `PC connected: device=${deviceId.slice(0, 8)}, mobile=${!!conn.mobile}`)
    notifyPeer(conn, 'pc', deviceId)
    bindSocket(ws, conn, 'pc', deviceId)
    return
  }

  // ---- 手机端：必须出示与电脑一致的 token ----
  if (role === 'mobile') {
    if (!deviceId || pcTokens.get(deviceId) !== token) {
      ws.close(4002, 'Token 无效或设备不匹配')
      return
    }
    const conn = getOrCreateConnection(deviceId)
    conn.lastSeen = Date.now()
    // A4：手机连接去重防御 —— 若已存在手机连接（多为多实例/重复连接，根因 1.3.1），
    // 主动 terminate 旧连接并记录告警，避免同一 deviceId 出现多个 mobile 导致 payload 混乱。
    if (conn.mobile && conn.mobile !== ws && conn.mobile.readyState === 1) {
      log('warn', `Duplicate mobile connection detected for device=${deviceId.slice(0, 8)} (terminating old); possible multi-instance / multiple tabs`)
      conn.mobile.terminate()
    }
    conn.mobile = ws
    conn.deviceId = deviceId

    log('info', `Mobile connected: device=${deviceId.slice(0, 8)}, pc=${!!conn.pc}`)
    notifyPeer(conn, 'mobile', deviceId)
    bindSocket(ws, conn, 'mobile', deviceId)
    return
  }

  // 未知角色
  ws.close(4004, '未知 role')
})

function notifyPeer(conn, role, deviceId) {
  const notify = {
    type: 'status',
    data: { event: `${role}_connected`, pc: !!conn.pc, mobile: !!conn.mobile },
    timestamp: Date.now(),
  }
  const target = role === 'pc' ? conn.mobile : conn.pc
  if (target && target.readyState === 1) {
    target.send(JSON.stringify(notify))
  }
}

function bindSocket(ws, conn, role, deviceId) {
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

      // token 轮换在线更新：电脑配对成功后下发新 token，原地更新权威登记。
      // 免断线重连，消除"配对成功 → 手机立即连接 → 仍被旧 token 4002 拒绝"的窗口。
      // 仅信任 PC 角色连接（其接入时已出示旧 token 完成一次鉴权）。
      // 回执 token_update_ack 供电脑端确认；旧版电脑端不识别 ack 亦无影响。
      if (msg.type === 'token_update' && role === 'pc' && typeof msg.token === 'string' && msg.token.length >= 32) {
        pcTokens.set(deviceId, msg.token)
        ws.send(JSON.stringify({ type: 'token_update_ack', data: { ok: true } }))
        log('info', `Token rotated in-place for PC device=${deviceId.slice(0, 8)}`)
        return
      }

      // 电脑对"转发配对"请求的回程：写回 HTTPS res
      if (
        (msg.type === 'http_response' || msg.type === 'sse_chunk' ||
         msg.type === 'sse_done' || msg.type === 'http_error') &&
        msg.data && pendingHttp.has(msg.data.requestId)
      ) {
        handlePendingHttp(msg)
        return
      }

      // 其余消息走 pc↔mobile 中转
      routeMessage(deviceId, role, msg)
    } catch (err) {
      log('warn', `Message parse error: ${err.message}`)
    }
  })

  ws.on('close', () => {
    if (role === 'pc' && conn.pc === ws) {
      conn.pc = null
      pcSockets.delete(deviceId)
      pcTokens.delete(deviceId)
    }
    if (role === 'mobile' && conn.mobile === ws) conn.mobile = null
    log('info', `${role.toUpperCase()} disconnected: device=${deviceId.slice(0, 8)}, pc=${!!conn.pc}, mobile=${!!conn.mobile}`)

    const notify = {
      type: 'status',
      data: { event: `${role}_disconnected`, pc: !!conn.pc, mobile: !!conn.mobile },
      timestamp: Date.now(),
    }
    const target = role === 'pc' ? conn.mobile : conn.pc
    if (target && target.readyState === 1) {
      target.send(JSON.stringify(notify))
    }
  })

  ws.on('error', (err) => {
    log('error', `WS error (${role}): ${err.message}`)
  })
}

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
