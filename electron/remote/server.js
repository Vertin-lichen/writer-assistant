/**
 * 本地 HTTP + SSE Server（M1 同 Wi-Fi 直连模式）
 *
 * 监听 0.0.0.0:17530，提供：
 * - GET  /api/health            健康检查（无需鉴权）
 * - POST /api/pair              配对码 → Token
 * - GET  /api/workspaces        工作区列表
 * - GET  /api/novels            小说列表
 * - GET  /api/chapters/:novelId 章节列表
 * - GET  /api/chapter/:id       单章完整
 * - GET  /api/cards/:wsId       卡片列表
 * - GET  /api/inspirations/:novelId 灵感列表
 * - POST /api/chat              SSE 流式对话
 * - POST /api/writing           SSE 流式创作（工具循环 + 章节落库）
 *
 * 鉴权：Authorization: Bearer <token>（/api/health 和 /api/pair 豁免）
 */

const http = require('http')
const os = require('os')
const { URL } = require('url')
const { store, generateId } = require('../store')
const { handleWriting } = require('./writingHandler')
const {
  listChapters, getChapter, getAllChapters,
} = require('../repo/chapters')
const { listStoryCards } = require('../repo/storyCards')
const { listInspirations, getInspiration, createInspiration, updateInspiration } = require('../repo/inspirations')
const { listSessionsByNovel } = require('../repo/sessions')
const {
  createPairCode, validatePairCode, consumePairCode, recordPairAttempt,
  issueToken, validateToken, getToken, ensureDeviceId, getRemoteConfig,
} = require('./auth')
const { EventType, SeqCounter, createEvent, serializeEvent } = require('./wsProtocol')
const { notifyTokenRotated } = require('./relayClient')
const { toHttpsOrigin } = require('./urls')

const PORT = 17530
const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
}

// ===== 鉴权 =====

function extractToken(req) {
  const auth = req.headers['authorization'] || ''
  if (auth.startsWith('Bearer ')) return auth.slice(7).trim()
  return null
}

function requireAuth(req, res) {
  const token = extractToken(req)
  if (!token || !validateToken(token)) {
    res.writeHead(401, { 'Content-Type': 'application/json', ...CORS_HEADERS })
    res.end(JSON.stringify({ error: '未授权或 token 失效' }))
    return false
  }
  return true
}

// ===== 路由处理 =====

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...CORS_HEADERS })
  res.end(JSON.stringify(data))
}

function parseBody(req) {
  return new Promise((resolve, reject) => {
    let raw = ''
    req.on('data', (chunk) => { raw += chunk })
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {})
      } catch (e) {
        reject(e)
      }
    })
    req.on('error', reject)
  })
}

// ===== 只读数据端点 =====

function handleDataRoutes(req, res, pathname) {
  // GET /api/workspaces
  if (req.method === 'GET' && pathname === '/api/workspaces') {
    return sendJson(res, 200, store.get('workspaces', []))
  }

  // GET /api/novels?workspaceId=xxx
  if (req.method === 'GET' && pathname === '/api/novels') {
    const url = new URL(req.url, `http://localhost:${PORT}`)
    const wsId = url.searchParams.get('workspaceId')
    const novels = store.get('novels', [])
    const filtered = wsId ? novels.filter((n) => (n.workspaceId || 'ws_default') === wsId) : novels
    return sendJson(res, 200, filtered)
  }

  // GET /api/chapters/:novelId
  const chaptersMatch = pathname.match(/^\/api\/chapters\/([^/]+)$/)
  if (req.method === 'GET' && chaptersMatch) {
    return sendJson(res, 200, listChapters(chaptersMatch[1]))
  }

  // GET /api/chapter/:id（单章完整含正文）
  const chapterMatch = pathname.match(/^\/api\/chapter\/([^/]+)$/)
  if (req.method === 'GET' && chapterMatch) {
    const ch = getChapter(chapterMatch[1])
    if (!ch) return sendJson(res, 404, { error: '章节不存在' })
    return sendJson(res, 200, ch)
  }

  // GET /api/cards/:workspaceId?type=xxx
  const cardsMatch = pathname.match(/^\/api\/cards\/([^/]+)$/)
  if (req.method === 'GET' && cardsMatch) {
    const url = new URL(req.url, `http://localhost:${PORT}`)
    const type = url.searchParams.get('type') || undefined
    return sendJson(res, 200, listStoryCards(cardsMatch[1], type))
  }

  // GET /api/inspirations/:novelId（列表，不含正文）
  const inspMatch = pathname.match(/^\/api\/inspirations\/([^/]+)$/)
  if (req.method === 'GET' && inspMatch) {
    return sendJson(res, 200, listInspirations(inspMatch[1]))
  }

  // GET /api/inspiration/:id（单条含正文）
  const inspOne = pathname.match(/^\/api\/inspiration\/([^/]+)$/)
  if (req.method === 'GET' && inspOne) {
    const n = getInspiration(inspOne[1])
    if (!n) return sendJson(res, 404, { error: '灵感不存在' })
    return sendJson(res, 200, n)
  }

  // GET /api/sessions/:novelId
  const sessMatch = pathname.match(/^\/api\/sessions\/([^/]+)$/)
  if (req.method === 'GET' && sessMatch) {
    return sendJson(res, 200, listSessionsByNovel(sessMatch[1]))
  }

  // GET /api/conversations（对话列表，按当前工作区过滤）
  if (req.method === 'GET' && pathname === '/api/conversations') {
    const s = store.get('settings', {})
    const wsId = s.currentWorkspaceId || 'ws_default'
    const convs = store.get('conversations', [])
      .filter((c) => (c.workspaceId || 'ws_default') === wsId)
      .sort((a, b) => b.updatedAt - a.updatedAt)
    return sendJson(res, 200, convs)
  }

  // GET /api/messages/:conversationId（消息列表）
  const msgsMatch = pathname.match(/^\/api\/messages\/([^/]+)$/)
  if (req.method === 'GET' && msgsMatch) {
    const msgs = store.get('messages', [])
      .filter((m) => m.conversationId === msgsMatch[1])
      .sort((a, b) => a.timestamp - b.timestamp)
    return sendJson(res, 200, msgs)
  }

  // GET /api/settings（脱敏，不含 apiKey）
  if (req.method === 'GET' && pathname === '/api/settings') {
    const s = store.get('settings', {})
    return sendJson(res, 200, {
      model: s.model,
      responseMode: s.responseMode,
      searchEnabled: s.searchEnabled,
      inspirationFreeAccess: s.inspirationFreeAccess,
      systemPrompt: s.systemPrompt ? '(已配置)' : '(未配置)',
    })
  }

  return false
}

// ===== 配对端点 =====

async function handlePair(req, res, pathname) {
  // POST /api/pair { code } → { token, deviceId, lanIp }
  if (req.method === 'POST' && pathname === '/api/pair') {
    const body = await parseBody(req)
    const code = String(body.code || '').trim()
    if (!code) return sendJson(res, 400, { error: '请输入配对码' })

    if (!validatePairCode(code)) {
      recordPairAttempt()
      return sendJson(res, 401, { error: '配对码无效或已过期' })
    }

    const deviceId = consumePairCode(code)
    if (!deviceId) return sendJson(res, 401, { error: '配对码消费失败' })

    const token = issueToken(deviceId)
    // P1-A：token 已轮换，立即同步中转连接。
    // 必须在响应回传【之前】调用：token_update 与配对响应走同一条中转 WS（TCP 有序），
    // 保证手机拿到新 token 去连服务器时，服务器侧登记的已是新 token（消除 4002 窗口）。
    try { notifyTokenRotated() } catch (err) {
      console.warn('[remote-server] 同步中转 token 失败:', err.message)
    }
    // C1：下发电脑内网 IPv4，供手机端在家优先走局域网直连（LAN⇔relay 漫游）
    const lanIp = getLanIpv4()
    // P3：一并下发中转 HTTPS 地址——在家扫局域网码配对时手机也能记住中转地址，离家自动切中转
    const relayUrl = toHttpsOrigin(store.get('settings', {}).relayServer || '')
    return sendJson(res, 200, { token, deviceId, expiresIn: 90 * 24 * 60 * 60, lanIp, relayUrl })
  }

  return false
}

/**
 * 取电脑内网 IPv4（过滤回环/虚拟网卡/链路本地）。
 * 用于 /api/pair 下发给手机端，使其在家优先走局域网直连。
 */
function getLanIpv4() {
  try {
    const ifaces = os.networkInterfaces()
    for (const name of Object.keys(ifaces)) {
      const list = ifaces[name]
      if (!list) continue
      for (const ni of list) {
        if (ni.family !== 'IPv4' || ni.internal) continue
        // 跳过虚拟网卡（常见虚拟平台前缀）
        if (/^(Virtual|VMware|Hyper-V|vEthernet|docker|br-|vboxnet)/i.test(name)) continue
        const ip = ni.address
        // 仅返回私有网段（家用/办公局域网）
        if (/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip)) return ip
      }
    }
  } catch {
    /* noop */
  }
  return ''
}

// ===== SSE 流式对话 =====

/**
 * 从 settings + active profile 解析连接信息（主进程版，简化版无 failover）
 */
function resolveConnection() {
  const s = store.get('settings', {})
  const profiles = s.apiProfiles || []
  const active = profiles.find((p) => p.id === s.activeProfileId) || profiles[0]
  if (!active) {
    return {
      baseUrl: s.baseUrl || 'https://api.deepseek.com/v1',
      apiKey: s.apiKey,
      model: s.model || 'deepseek-v4-flash',
      provider: 'deepseek',
      systemPrompt: s.systemPrompt || '你是一个有帮助的AI助手。',
    }
  }
  return {
    baseUrl: active.baseUrl,
    apiKey: active.apiKey,
    model: active.activeModelId || s.model,
    provider: active.provider,
    systemPrompt: s.systemPrompt || '你是一个有帮助的AI助手。',
  }
}

/**
 * 按思考协议构造 thinking 参数（与 api.ts buildThinkingParamsByProfile 对齐）
 */
function buildThinkingParams(provider, model, mode) {
  if (mode === 'fast') return {}
  // DeepSeek 官方
  if (provider === 'deepseek') {
    return { thinking: { type: 'enabled' }, reasoning_effort: mode === 'deep_think' ? 'max' : 'high' }
  }
  // 硅基流动
  if (provider === 'siliconflow') {
    if (/DeepSeek-V4/i.test(model)) return { enable_thinking: true, reasoning_effort: mode === 'deep_think' ? 'max' : 'high' }
    if (/GLM|Qwen/i.test(model)) return { enable_thinking: true }
    return {}
  }
  return {}
}

/**
 * POST /api/chat { text, history? } → SSE 流式
 *
 * SSE 事件格式：
 * data: {"type":"chat_chunk","seq":1,"sessionId":"xxx","data":{"content":"增量文本"}}
 * data: {"type":"chat_done","seq":N,"data":{"finalContent":"..."}}
 */
async function handleChat(req, res) {
  const body = await parseBody(req)
  const text = String(body.text || '').trim()
  if (!text) return sendJson(res, 400, { error: '消息不能为空' })

  const conn = resolveConnection()
  if (!conn.apiKey) return sendJson(res, 500, { error: '未配置 API Key，请在电脑端设置' })

  // 构造 SSE 响应
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
    ...CORS_HEADERS,
  })

  const sessionId = `chat_${Date.now()}`
  const seq = new SeqCounter()

  const send = (type, data) => {
    res.write(`data: ${serializeEvent(createEvent(type, sessionId, data, seq.next()))}\n\n`)
  }

  send(EventType.STATUS, { code: 'connected', message: '已连接电脑端' })

  // 消息持久化：获取或创建对话 + 保存用户消息
  let conversationId = body.conversationId
  if (!conversationId) {
    const s = store.get('settings', {})
    const wsId = s.currentWorkspaceId || 'ws_default'
    const convs = store.get('conversations', [])
    const newConv = {
      id: generateId(),
      title: text.slice(0, 30) + (text.length > 30 ? '...' : ''),
      workspaceId: wsId,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }
    convs.unshift(newConv)
    store.set('conversations', convs)
    conversationId = newConv.id
    send(EventType.STATUS, { code: 'conversation_created', conversationId, title: newConv.title })
  }

  // 保存用户消息到 store
  const allMsgs = store.get('messages', [])
  allMsgs.push({
    id: generateId(),
    conversationId,
    role: 'user',
    content: text,
    timestamp: Date.now(),
  })
  store.set('messages', allMsgs)

  // 构造 LLM 请求
  const mode = store.get('settings', {}).responseMode || 'fast'

  // 加载历史消息：优先从 conversationId 加载（与桌面端对话同步），其次用 body.history
  let history = []
  if (body.conversationId) {
    const dbMsgs = store.get('messages', [])
      .filter((m) => m.conversationId === body.conversationId)
      .sort((a, b) => a.timestamp - b.timestamp)
    history = dbMsgs.map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content || '' }))
  } else if (Array.isArray(body.history)) {
    history = body.history
  }

  // 远程访问默认开启联网检索和灵感自由访问（可被请求体覆盖）
  // 当前为配置层，实际工具循环功能等 P5 实现
  const searchEnabled = body.searchEnabled !== undefined ? body.searchEnabled : true
  const inspirationFreeAccess = body.inspirationFreeAccess !== undefined ? body.inspirationFreeAccess : true

  const messages = [
    { role: 'system', content: conn.systemPrompt },
    ...history.map((m) => ({ role: m.role, content: m.content })),
    { role: 'user', content: text },
  ]

  const requestBody = {
    model: conn.model,
    messages,
    max_tokens: store.get('settings', {}).maxTokens || 4096,
    stream: true,
    stream_options: { include_usage: true },
    ...buildThinkingParams(conn.provider, conn.model, mode),
  }

  const url = (conn.baseUrl || '').replace(/\/+$/, '') + '/chat/completions'

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${conn.apiKey}`,
        'Content-Type': 'application/json',
        'Accept': 'text/event-stream',
      },
      body: JSON.stringify(requestBody),
    })

    if (!response.ok) {
      const errText = await response.text()
      send(EventType.ERROR, { message: `API 请求失败 (${response.status}): ${errText.slice(0, 500)}`, code: 'API_ERROR' })
      send(EventType.CHAT_DONE, { finalContent: '' })
      res.end()
      return
    }

    if (!response.body) {
      send(EventType.ERROR, { message: '响应体为空', code: 'EMPTY_BODY' })
      send(EventType.CHAT_DONE, { finalContent: '' })
      res.end()
      return
    }

    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    let fullContent = ''
    let fullReasoning = ''

    while (true) {
      const { done, value } = await reader.read()
      if (done) break

      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split('\n')
      buffer = lines.pop() || ''

      for (const line of lines) {
        const trimmed = line.trim()
        if (!trimmed || trimmed.startsWith(':') || !trimmed.startsWith('data:')) continue

        const data = trimmed.slice(5).trim()
        if (data === '[DONE]') continue

        try {
          const chunk = JSON.parse(data)
          const delta = chunk.choices?.[0]?.delta

          if (delta?.content) {
            fullContent += delta.content
            send(EventType.CHAT_CHUNK, { content: delta.content })
          }
          if (delta?.reasoning_content) {
            fullReasoning += delta.reasoning_content
            send(EventType.REASONING_CHUNK, { content: delta.reasoning_content })
          }

          if (chunk.usage) {
            send(EventType.METRICS, {
              promptTokens: chunk.usage.prompt_tokens,
              completionTokens: chunk.usage.completion_tokens,
              totalTokens: chunk.usage.total_tokens,
              reasoningTokens: chunk.usage.completion_tokens_details?.reasoning_tokens,
            })
          }
        } catch {
          // skip unparseable lines
        }
      }
    }

    // 保存 AI 消息到 store（与桌面端同步）
    const msgs = store.get('messages', [])
    msgs.push({
      id: generateId(),
      conversationId,
      role: 'assistant',
      content: fullContent,
      reasoningContent: fullReasoning || undefined,
      timestamp: Date.now(),
    })
    store.set('messages', msgs)

    // 更新对话时间
    const convs = store.get('conversations', [])
    const conv = convs.find((c) => c.id === conversationId)
    if (conv) {
      conv.updatedAt = Date.now()
      store.set('conversations', convs)
    }

    send(EventType.CHAT_DONE, { finalContent: fullContent, conversationId })
  } catch (err) {
    send(EventType.ERROR, { message: err.message || '请求失败', code: 'NETWORK_ERROR' })
    send(EventType.CHAT_DONE, { finalContent: '' })
  } finally {
    res.end()
  }
}

// ===== 主请求处理 =====

async function handleRequest(req, res) {
  // CORS 预检
  if (req.method === 'OPTIONS') {
    res.writeHead(204, CORS_HEADERS)
    res.end()
    return
  }

  const url = new URL(req.url, `http://localhost:${PORT}`)
  const pathname = url.pathname

  // 健康检查（无需鉴权）
  if (req.method === 'GET' && pathname === '/api/health') {
    return sendJson(res, 200, {
      ok: true,
      service: 'writer-assistant-remote',
      version: '1.0',
      deviceId: ensureDeviceId(),
      hasToken: !!getToken(),
      config: getRemoteConfig(),
    })
  }

  // 根路径返回状态页（方便浏览器直接访问查看服务状态）
  if (req.method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
    const cfg = getRemoteConfig()
    const html = `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>作家助手远程服务</title>
<style>body{font-family:sans-serif;max-width:600px;margin:80px auto;padding:20px;text-align:center}
.ok{color:#0F6E56}.warn{color:#BA7517}a{color:#534AB7;font-size:18px}</style></head>
<body><h1>作家助手远程服务</h1>
<p>服务状态：<span class="ok">运行中</span></p>
<p>设备 ID：<code>${cfg.deviceId}</code></p>
<p>已配对：<span class="${cfg.hasToken ? 'ok' : 'warn'}">${cfg.hasToken ? '是' : '否'}</span></p>
<hr><p><a href="/test">打开手机测试页 →</a></p>
<p style="color:#888;font-size:13px">API：/api/health /api/pair /api/chat</p>
</body></html>`
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', ...CORS_HEADERS })
    res.end(html)
    return
  }

  // PWA / 测试页（优先返回 mobile-web 构建产物，回退到旧版测试页）
  if (req.method === 'GET' && (pathname === '/test' || pathname === '/app' || pathname === '/test/')) {
    const fs = require('fs')
    const path = require('path')

    // 优先：mobile-web 构建产物（完整 PWA）
    const pwaPath = path.join(__dirname, '..', '..', 'mobile-web', 'dist', 'index.html')
    if (fs.existsSync(pwaPath)) {
      // 静态文件服务：/test/assets/xxx → mobile-web/dist/assets/xxx
      if (pathname !== '/test' && pathname !== '/app' && pathname !== '/test/') {
        const staticPath = path.join(__dirname, '..', 'mobile-web', 'dist', pathname.replace('/test/', ''))
        if (fs.existsSync(staticPath)) {
          const ext = path.extname(staticPath)
          const types = { '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json', '.svg': 'image/svg+xml' }
          res.writeHead(200, { 'Content-Type': types[ext] || 'application/octet-stream', ...CORS_HEADERS })
          fs.createReadStream(staticPath).pipe(res)
          return
        }
      }
      try {
        const content = fs.readFileSync(pwaPath, 'utf-8')
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', ...CORS_HEADERS })
        res.end(content)
        return
      } catch {}
    }

    // 回退：旧版测试页
    const testPath = path.join(__dirname, 'mobile-test', 'index.html')
    try {
      const content = fs.readFileSync(testPath, 'utf-8')
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', ...CORS_HEADERS })
      res.end(content)
    } catch {
      sendJson(res, 500, { error: '测试页文件未找到' })
    }
    return
  }

  // 静态文件服务（PWA 构建产物：assets/manifest/icon 等，免鉴权）
  if (req.method === 'GET') {
    const fs = require('fs')
    const path = require('path')
    const staticRoot = path.join(__dirname, '..', '..', 'mobile-web', 'dist')
    const safePath = path.normalize(pathname).replace(/^(\.\.[/\\])+/, '')
    const filePath = path.join(staticRoot, safePath)
    if (filePath.startsWith(staticRoot) && fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
      const ext = path.extname(filePath)
      const types = { '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg', '.json': 'application/json', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' }
      res.writeHead(200, { 'Content-Type': types[ext] || 'application/octet-stream', ...CORS_HEADERS })
      fs.createReadStream(filePath).pipe(res)
      return
    }
  }

  // 配对端点（无需鉴权）
  const pairResult = await handlePair(req, res, pathname)
  if (pairResult !== false) return

  // 以下端点需要鉴权
  if (!requireAuth(req, res)) return

  // SSE 流式对话
  if (req.method === 'POST' && pathname === '/api/chat') {
    return await handleChat(req, res)
  }

  // SSE 流式创作（工具循环 + 章节落库）
  if (req.method === 'POST' && pathname === '/api/writing') {
    const body = await parseBody(req)
    return await handleWriting(req, res, body)
  }

  // 新建灵感笔记 { novelId, workspaceId, title, tags?, content?, pinned? }
  if (req.method === 'POST' && pathname === '/api/inspiration') {
    const b = await parseBody(req)
    if (!b.novelId) return sendJson(res, 400, { error: '缺少 novelId' })
    return sendJson(res, 200, createInspiration(b))
  }

  // 更新灵感笔记 { title?, tags?, pinned?, content? }
  const inspUpd = pathname.match(/^\/api\/inspiration\/([^/]+)$/)
  if (req.method === 'PUT' && inspUpd) {
    const b = await parseBody(req)
    const r = updateInspiration(inspUpd[1], b)
    if (!r) return sendJson(res, 404, { error: '灵感不存在' })
    return sendJson(res, 200, r)
  }

  // 只读数据端点
  const dataResult = handleDataRoutes(req, res, pathname)
  if (dataResult !== false) return

  // 404
  sendJson(res, 404, { error: `未知端点: ${req.method} ${pathname}` })
}

// ===== 启动 server =====

let _server = null

function startLocalServer() {
  if (_server) return _server

  _server = http.createServer((req, res) => {
    handleRequest(req, res).catch((err) => {
      console.error('[remote-server] error:', err)
      if (!res.headersSent) {
        sendJson(res, 500, { error: err.message || '服务器内部错误' })
      }
    })
  })

  _server.listen(PORT, '0.0.0.0', () => {
    const addr = _server.address()
    console.log(`[remote-server] listening on 0.0.0.0:${PORT} (M1 同 Wi-Fi 直连)`)
  })

  _server.on('error', (err) => {
    console.error('[remote-server] listen error:', err)
  })

  return _server
}

function stopLocalServer() {
  if (_server) {
    _server.close()
    _server = null
  }
}

module.exports = { startLocalServer, stopLocalServer, getLanIpv4, toHttpsOrigin, PORT }
