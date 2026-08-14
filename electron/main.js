const { app, BrowserWindow, ipcMain, dialog } = require('electron')
const path = require('path')
const fs = require('fs')
const { store, generateId } = require('./store')
const { migrateIfNeeded } = require('./migrate')
const { registerChapterIpc, removeNovelFiles, setChapterBroadcast } = require('./repo/chapters')
const { registerInspirationIpc, removeInspirationFiles } = require('./repo/inspirations')
const { registerWorkspaceIpc } = require('./repo/workspaces')
const { registerStoryCardIpc } = require('./repo/storyCards')
const { registerArcSummaryIpc } = require('./repo/arcSummaries')
const { registerPendingUpdateIpc } = require('./repo/pendingUpdates')
const { registerStoryToolsIpc } = require('./repo/storyTools')
const { registerImportIpc } = require('./repo/importParser')
const { registerSessionIpc, setSessionBroadcast } = require('./repo/sessions')
const { registerTokensIpc } = require('./repo/tokens')
const { registerSearchToolsIpc } = require('./repo/searchTools')
const { initLogSystem, registerAgentLogsIpc } = require('./repo/agentLogs')
const { startLocalServer } = require('./remote/server')
const { startRelayClient, stopRelayClient } = require('./remote/relayClient')
const { createPairCode, getToken, revokeToken, getRemoteConfig } = require('./remote/auth')

let mainWindow = null

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 900,
    minHeight: 600,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
    title: '作家助手',
    autoHideMenuBar: true,
    show: false,
    icon: path.join(__dirname, '..', 'public', 'icon.ico'),
  })

  mainWindow.once('ready-to-show', () => {
    mainWindow.show()
  })

  const isDev = !app.isPackaged
  if (isDev) {
    mainWindow.loadURL('http://localhost:5173')
    // 开发模式自动打开 DevTools（detach 模式，独立窗口）
    mainWindow.webContents.once('dom-ready', () => {
      mainWindow.webContents.openDevTools({ mode: 'detach' })
    })
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'))
  }

  // F12 切换 DevTools（开发和生产都可用）
  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.key === 'F12' && input.type === 'keyDown') {
      mainWindow.webContents.toggleDevTools()
      event.preventDefault()
    }
    // Ctrl+Shift+I 也触发（兼容习惯）
    if (input.key === 'I' && input.control && input.shift && input.type === 'keyDown') {
      mainWindow.webContents.toggleDevTools()
      event.preventDefault()
    }
  })
}

app.whenReady().then(() => {
  // 迁移必须在窗口创建前、store 首次使用后执行
  migrateIfNeeded()
  // 初始化日志系统（创建目录、清理过期）
  initLogSystem(store)
  // 注册各 repo 的 IPC（chapters 由 repo 提供，含 list/get/getAll/add/update/delete/importFromConversation）
  registerChapterIpc(ipcMain)
  registerWorkspaceIpc(ipcMain)
  registerStoryCardIpc(ipcMain)
  registerArcSummaryIpc(ipcMain)
  registerPendingUpdateIpc(ipcMain)
  registerStoryToolsIpc(ipcMain)
  registerSessionIpc(ipcMain)
  registerTokensIpc(ipcMain)
  registerSearchToolsIpc(ipcMain, store)
  registerAgentLogsIpc(ipcMain, store)
  registerInspirationIpc(ipcMain)
  createWindow()
  registerImportIpc(ipcMain, dialog, mainWindow)
  // 远程访问：启动本地 HTTP+SSE server（M1 同 Wi-Fi 直连，手机浏览器可访问）
  startLocalServer()
  // 远程访问：启动服务器中转客户端（M2 远程模式，电脑主动出站连服务器）
  startRelayClient()

  // 远程访问：IPC 供桌面端 UI 调用
  ipcMain.handle('remote:generatePairCode', () => createPairCode())
  // P0-5：在 getRemoteConfig 基础上补充"真实探活"——
  // 本地 17530 是否真能服务手机 + relay 的 pcConnected（电脑是否真经服务器连着）。
  ipcMain.handle('remote:getStatus', async () => {
    const base = getRemoteConfig()
    const out = {
      ...base,
      localHealthy: null,
      localDetail: null,
      relayPcConnected: null,
    }
    // 本地 17530 探活（手机取数的最后一跳）
    try {
      const ctrl = new AbortController()
      const t = setTimeout(() => ctrl.abort(), 2000)
      const r = await fetch('http://localhost:17530/api/health', { signal: ctrl.signal })
      clearTimeout(t)
      if (r.ok) {
        const j = await r.json()
        out.localHealthy = true
        out.localDetail = { deviceId: j.deviceId, hasToken: j.hasToken }
      } else {
        out.localHealthy = false
      }
    } catch {
      out.localHealthy = false
    }
    // relay 探活（电脑是否真经服务器连着；pcConnected>=1 才是真在线）
    if (base.relayServer) {
      try {
        const u = new URL(String(base.relayServer).trim())
        const origin = `${u.protocol}//${u.host}`
        const ctrl = new AbortController()
        const t = setTimeout(() => ctrl.abort(), 3000)
        const r = await fetch(`${origin}/api/health`, { signal: ctrl.signal })
        clearTimeout(t)
        if (r.ok) {
          const j = await r.json()
          out.relayPcConnected = j.pcConnected
        }
      } catch {
        out.relayPcConnected = null
      }
    }
    return out
  })
  ipcMain.handle('remote:revoke', () => { revokeToken(); return true })
  // 章节变更 → 广播到渲染端（小说列表自动刷新）
  setChapterBroadcast(() => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('chapters:changed')
    }
  })
  // 创作会话变更 → 广播到渲染端（桌面 WritingChat 实时刷新，双端同步）
  setSessionBroadcast((novelId) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('sessions:changed', novelId)
    }
  })
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

// ===== IPC: 通用数据操作 =====

// --- 对话 ---
ipcMain.handle('conversations:list', (event, workspaceId) => {
  const convs = store.get('conversations', [])
  // workspaceId 省略 → 返回全部（向后兼容）；传入则按工作区过滤（null/undefined 视为默认工作区）
  if (workspaceId === undefined) return convs
  const target = workspaceId || 'ws_default'
  return convs.filter((c) => (c.workspaceId || 'ws_default') === target)
})

ipcMain.handle('conversations:create', (event, title) => {
  const settings = migrateSettings(store.get('settings'))
  const conv = {
    id: generateId(),
    title: title || '新对话',
    workspaceId: settings.currentWorkspaceId || 'ws_default',
    createdAt: Date.now(),
    updatedAt: Date.now(),
  }
  const convs = store.get('conversations', [])
  convs.unshift(conv)
  store.set('conversations', convs)
  return conv
})

ipcMain.handle('conversations:delete', (event, id) => {
  let convs = store.get('conversations', [])
  convs = convs.filter((c) => c.id !== id)
  store.set('conversations', convs)
  let msgs = store.get('messages', [])
  msgs = msgs.filter((m) => m.conversationId !== id)
  store.set('messages', msgs)
  let docs = store.get('documents', [])
  docs = docs.filter((d) => d.conversationId !== id)
  store.set('documents', docs)
  return true
})

ipcMain.handle('conversations:updateTitle', (event, id, title) => {
  const convs = store.get('conversations', [])
  const conv = convs.find((c) => c.id === id)
  if (conv) {
    conv.title = title
    conv.updatedAt = Date.now()
    store.set('conversations', convs)
  }
  return true
})

// --- 消息 ---
ipcMain.handle('messages:list', (event, conversationId) => {
  const msgs = store.get('messages', [])
  return msgs.filter((m) => m.conversationId === conversationId).sort((a, b) => a.timestamp - b.timestamp)
})

ipcMain.handle('messages:add', (event, msg) => {
  const msgs = store.get('messages', [])
  const newMsg = {
    id: generateId(),
    ...msg,
    timestamp: Date.now(),
  }
  msgs.push(newMsg)
  store.set('messages', msgs)
  const convs = store.get('conversations', [])
  const conv = convs.find((c) => c.id === msg.conversationId)
  if (conv) {
    conv.updatedAt = Date.now()
    store.set('conversations', convs)
  }
  return newMsg
})

ipcMain.handle('messages:getAssistantMessages', (event, conversationId) => {
  const msgs = store.get('messages', [])
  return msgs
    .filter((m) => m.conversationId === conversationId && m.role === 'assistant')
    .map((m) => ({ id: m.id, content: m.content }))
})

// --- 文档 ---
ipcMain.handle('documents:list', (event, conversationId) => {
  const docs = store.get('documents', [])
  return docs.filter((d) => d.conversationId === conversationId)
})

ipcMain.handle('documents:add', (event, doc) => {
  const docs = store.get('documents', [])
  const newDoc = {
    id: generateId(),
    ...doc,
    uploadedAt: Date.now(),
  }
  docs.push(newDoc)
  store.set('documents', docs)
  return newDoc
})

ipcMain.handle('documents:delete', (event, id) => {
  let docs = store.get('documents', [])
  docs = docs.filter((d) => d.id !== id)
  store.set('documents', docs)
  return true
})

ipcMain.handle('documents:parseFile', async (event, filePath) => {
  try {
    const ext = path.extname(filePath).toLowerCase().slice(1)
    const buffer = fs.readFileSync(filePath)
    let content = ''

    if (ext === 'pdf') {
      const pdfParse = require('pdf-parse')
      const pdfData = await pdfParse(buffer)
      content = pdfData.text.slice(0, 50000)
    } else if (ext === 'docx') {
      const mammoth = require('mammoth')
      const result = await mammoth.extractRawText({ arrayBuffer: buffer })
      content = result.value.slice(0, 50000)
    } else if (['txt', 'md', 'csv', 'json'].includes(ext)) {
      content = buffer.toString('utf-8').slice(0, 50000)
    } else {
      throw new Error(`不支持的文件格式: .${ext}`)
    }

    return { success: true, content, fileName: path.basename(filePath), fileSize: buffer.length }
  } catch (err) {
    return { success: false, error: err.message }
  }
})

ipcMain.handle('dialog:openFile', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: '选择文件',
    filters: [
      { name: '文档', extensions: ['pdf', 'docx', 'txt', 'md', 'csv', 'json'] },
    ],
    properties: ['openFile'],
  })
  if (result.canceled) return null
  return result.filePaths[0]
})

ipcMain.handle('dialog:saveFile', async (event, defaultName) => {
  const result = await dialog.showSaveDialog(mainWindow, {
    title: '导出文件',
    defaultPath: defaultName,
    filters: [
      { name: 'Markdown', extensions: ['md'] },
      { name: '文本文件', extensions: ['txt'] },
    ],
  })
  if (result.canceled) return null
  return result.filePath
})

ipcMain.handle('file:write', (event, filePath, content) => {
  fs.writeFileSync(filePath, content, 'utf-8')
  return true
})

// --- 提示词模板 ---
ipcMain.handle('templates:list', () => {
  return store.get('promptTemplates', [])
})

ipcMain.handle('templates:create', (event, name, content) => {
  const templates = store.get('promptTemplates', [])
  const tpl = {
    id: generateId(),
    name,
    content,
    isDefault: false,
    createdAt: Date.now(),
  }
  templates.push(tpl)
  store.set('promptTemplates', templates)
  return tpl
})

ipcMain.handle('templates:update', (event, id, updates) => {
  const templates = store.get('promptTemplates', [])
  const tpl = templates.find((t) => t.id === id)
  if (tpl) {
    Object.assign(tpl, updates)
    store.set('promptTemplates', templates)
  }
  return tpl
})

ipcMain.handle('templates:delete', (event, id) => {
  let templates = store.get('promptTemplates', [])
  templates = templates.filter((t) => t.id !== id)
  store.set('promptTemplates', templates)
  return true
})

// --- 小说 ---
ipcMain.handle('novels:list', (event, workspaceId) => {
  const novels = store.get('novels', [])
  if (workspaceId === undefined) return novels
  const target = workspaceId || 'ws_default'
  return novels.filter((n) => (n.workspaceId || 'ws_default') === target)
})

ipcMain.handle('novels:create', (event, title, workspaceId) => {
  const settings = migrateSettings(store.get('settings'))
  const novels = store.get('novels', [])
  const novel = {
    id: generateId(),
    title: title || '新小说',
    workspaceId: workspaceId || settings.currentWorkspaceId || 'ws_default',
    createdAt: Date.now(),
    updatedAt: Date.now(),
  }
  novels.unshift(novel)
  store.set('novels', novels)
  return novel
})

ipcMain.handle('novels:delete', (event, id) => {
  let novels = store.get('novels', [])
  novels = novels.filter((n) => n.id !== id)
  store.set('novels', novels)
  // 删除关联章节（store + 正文文件目录）
  let chapters = store.get('chapters', [])
  chapters = chapters.filter((c) => c.novelId !== id)
  store.set('chapters', chapters)
  // 删除关联灵感笔记（store + 正文文件目录）
  let inspirations = store.get('inspirations', [])
  inspirations = inspirations.filter((n) => n.novelId !== id)
  store.set('inspirations', inspirations)
  removeNovelFiles(id)
  removeInspirationFiles(id)
  return true
})

ipcMain.handle('novels:updateTitle', (event, id, title) => {
  const novels = store.get('novels', [])
  const novel = novels.find((n) => n.id === id)
  if (novel) {
    novel.title = title
    novel.updatedAt = Date.now()
    store.set('novels', novels)
  }
  return true
})

// --- 设置 ---
const DEFAULT_SETTINGS = {
  apiKey: '',
  baseUrl: 'https://api.deepseek.com/v1',
  model: 'deepseek-v4-flash',
  responseMode: 'fast',
  reasoningEffort: 'high',
  temperature: 1.0,
  maxTokens: 4096,
  responseFormat: 'text',
  systemPrompt: '你是一个有帮助的AI助手。',
  selectedPromptTemplateId: null,
  dataVersion: 2,
  currentWorkspaceId: 'ws_default',
  // 多方案（Profile）架构
  apiProfiles: [],
  activeProfileId: '',
  autoFailover: false,
  // 联网检索（百度千帆 AI 搜索）
  searchEnabled: false,
  baiduSearchApiKey: '',
  searchTopK: 8,
  searchBudget: 3,
  fetchBudget: 3,
  searchSnippetMaxChars: 400,
  fetchMaxChars: 6000,
  searchRecencyFilter: '',
  searchPlannerEnabled: false,
  // 灵感笔记自由访问（默认关闭）
  inspirationFreeAccess: false,
}

// 内置方案模板（与渲染端 src/types/index.ts 的 SILICONFLOW_PRESET / DEEPSEEK_PRESET 保持一致）
const PROFILE_TEMPLATES = {
  siliconflow: {
    name: '硅基流动',
    provider: 'siliconflow',
    baseUrl: 'https://api.siliconflow.cn/v1',
    models: [
      { id: 'deepseek-ai/DeepSeek-V4-Flash', label: 'DeepSeek V4 Flash', maxOutput: 384000, maxContext: 1000000, supportsThinking: true, thinkingProfile: 'sf_bool', effortOptions: ['high', 'max'] },
      { id: 'deepseek-ai/DeepSeek-V4-Pro', label: 'DeepSeek V4 Pro', maxOutput: 384000, maxContext: 1000000, supportsThinking: true, thinkingProfile: 'sf_bool', effortOptions: ['high', 'max'] },
      { id: 'deepseek-ai/DeepSeek-R1', label: 'DeepSeek R1', maxOutput: 16384, maxContext: 128000, supportsThinking: true, thinkingProfile: 'none', effortOptions: [] },
      { id: 'Pro/zai-org/GLM-5.1', label: 'GLM-5.1', maxOutput: 16384, maxContext: 128000, supportsThinking: true, thinkingProfile: 'sf_bool_no_effort', effortOptions: [] },
      { id: 'Pro/zai-org/GLM-4.7', label: 'GLM-4.7', maxOutput: 16384, maxContext: 128000, supportsThinking: true, thinkingProfile: 'sf_bool_no_effort', effortOptions: [] },
      { id: 'Qwen/Qwen3.6-35B-A3B', label: 'Qwen3.6-35B-A3B', maxOutput: 16384, maxContext: 128000, supportsThinking: true, thinkingProfile: 'sf_bool_no_effort', effortOptions: [] },
      { id: 'Qwen/Qwen3-8B', label: 'Qwen3-8B（免费）', maxOutput: 8192, maxContext: 32000, supportsThinking: true, thinkingProfile: 'sf_bool_no_effort', effortOptions: [] },
      { id: 'THUDM/glm-4-9b-chat', label: 'GLM-4-9B（免费）', maxOutput: 8192, maxContext: 32000, supportsThinking: false, thinkingProfile: 'none', effortOptions: [] },
    ],
  },
  deepseek: {
    name: 'DeepSeek 官方',
    provider: 'deepseek',
    baseUrl: 'https://api.deepseek.com/v1',
    models: [
      { id: 'deepseek-v4-flash', label: 'V4 Flash', maxOutput: 384000, maxContext: 1000000, supportsThinking: true, thinkingProfile: 'deepseek', effortOptions: ['high', 'max'] },
      // V4-Pro 与 Flash 同为 1M 上下文 / 384K 输出（官方参数，2026-08 核实）
      { id: 'deepseek-v4-pro', label: 'V4 Pro', maxOutput: 384000, maxContext: 1000000, supportsThinking: true, thinkingProfile: 'deepseek', effortOptions: ['high', 'max'] },
    ],
  },
  // OpenAI 兼容模板（与渲染端 PROVIDER_PRESETS 保持一致；协议走 openai 适配层）
  zhipu: {
    name: '智谱 AI（GLM）',
    provider: 'openai',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    models: [
      { id: 'glm-5.1', label: 'GLM-5.1', maxOutput: 16384, maxContext: 128000, supportsThinking: true },
      { id: 'glm-4.7', label: 'GLM-4.7', maxOutput: 16384, maxContext: 128000, supportsThinking: true },
      { id: 'glm-4-air', label: 'GLM-4-Air', maxOutput: 16384, maxContext: 128000, supportsThinking: true },
    ],
  },
  bailian: {
    name: '阿里云百炼',
    provider: 'openai',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    models: [
      { id: 'qwen3.5-max', label: 'Qwen3.5-Max', maxOutput: 16384, maxContext: 128000, supportsThinking: true },
      { id: 'qwen3-235b-a22b', label: 'Qwen3-235B-A22B', maxOutput: 16384, maxContext: 128000, supportsThinking: true },
      { id: 'qwen-turbo-latest', label: 'Qwen-Turbo', maxOutput: 8192, maxContext: 128000, supportsThinking: false },
    ],
  },
  volcano: {
    name: '火山方舟',
    provider: 'openai',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    models: [
      { id: 'doubao-pro-32k', label: 'Doubao-Pro-32K', maxOutput: 16384, maxContext: 32000, supportsThinking: false },
      { id: 'doubao-lite-4k', label: 'Doubao-Lite-4K', maxOutput: 8192, maxContext: 4000, supportsThinking: false },
    ],
  },
  moonshot: {
    name: 'Moonshot Kimi',
    provider: 'openai',
    baseUrl: 'https://api.moonshot.cn/v1',
    models: [
      { id: 'kimi-k2', label: 'Kimi K2', maxOutput: 16384, maxContext: 128000, supportsThinking: true },
      { id: 'kimi-latest', label: 'Kimi Latest', maxOutput: 16384, maxContext: 128000, supportsThinking: true },
    ],
  },
  groq: {
    name: 'Groq',
    provider: 'openai',
    baseUrl: 'https://api.groq.com/openai/v1',
    models: [
      { id: 'llama-3.3-70b-versatile', label: 'Llama 3.3 70B', maxOutput: 16384, maxContext: 128000, supportsThinking: false },
      { id: 'qwen-qwq-32b', label: 'Qwen QWQ 32B', maxOutput: 16384, maxContext: 128000, supportsThinking: true },
    ],
  },
  ollama: {
    name: '本地 Ollama',
    provider: 'openai',
    baseUrl: 'http://localhost:11434/v1',
    models: [],
  },
}

/** 主进程可直接读取（预填模型/合并模板时使用） */
function templateModelsByProvider(provider) {
  const key = provider === 'siliconflow' ? 'siliconflow' : provider === 'deepseek' ? 'deepseek' : null
  return key ? (PROFILE_TEMPLATES[key] ? PROFILE_TEMPLATES[key].models : null) : null
}

/** 思考协议推断（与渲染端 src/types/index.ts inferThinkingProfile 保持一致） */
function inferThinkingProfile(provider, modelId) {
  if (provider === 'deepseek') return { thinkingProfile: 'deepseek', effortOptions: ['high', 'max'] }
  if (provider === 'siliconflow') {
    if (/DeepSeek-V4/i.test(modelId)) return { thinkingProfile: 'sf_bool', effortOptions: ['high', 'max'] }
    if (/GLM|Qwen/i.test(modelId)) return { thinkingProfile: 'sf_bool_no_effort', effortOptions: [] }
    return { thinkingProfile: 'none', effortOptions: [] }
  }
  return { thinkingProfile: 'none', effortOptions: [] }
}

/** v2.4.3 模型参数修正（幂等）：
 *  1) DeepSeek 官方 V4-Pro 官方参数为 1M 上下文 / 384K 输出（旧模板 128K/8K 不准确）
 *  2) 为所有缺失思考协议的模型补齐 thinkingProfile / effortOptions */
function fixModelParams(profiles) {
  for (const p of profiles || []) {
    for (const m of p.models || []) {
      if (p.provider === 'deepseek' && m.id === 'deepseek-v4-pro') {
        m.maxContext = 1000000
        m.maxOutput = 384000
      }
      if (!m.thinkingProfile) Object.assign(m, inferThinkingProfile(p.provider, m.id))
    }
  }
}

function migrateSettings(stored) {
  const merged = { ...DEFAULT_SETTINGS, ...stored }
  // 阶段二：老数据自动生成默认方案（用既有连接信息；provider 按 baseUrl 推断）
  if (!Array.isArray(merged.apiProfiles) || merged.apiProfiles.length === 0) {
    const url = merged.baseUrl || ''
    const provider = /siliconflow/i.test(url) ? 'siliconflow'
      : /deepseek/i.test(url) ? 'deepseek' : 'openai'
    let template = PROFILE_TEMPLATES[provider] || PROFILE_TEMPLATES.deepseek
    if (provider === 'openai') {
      // 未知端点（OpenAI 兼容）：用已存模型建单模型方案
      template = {
        name: 'OpenAI 兼容',
        provider: 'openai',
        models: [{
          id: merged.model || 'gpt-4o',
          label: merged.model || 'gpt-4o',
          maxOutput: 16384,
          maxContext: 128000,
          supportsThinking: false,
        }],
      }
    }
    merged.apiProfiles = [{
      id: 'profile_default',
      name: template.name,
      provider: template.provider,
      baseUrl: merged.baseUrl,
      apiKey: merged.apiKey,
      models: template.models.map((m) => ({ ...m })),
      activeModelId: merged.model || template.models[0].id,
    }]
    merged.activeProfileId = 'profile_default'
  } else {
    // 老方案补全：把模板中新增的模型合并进既有方案（只追加不删除，按模型 ID 去重）。
    // 例如 v2.4.0 时代种子的硅基流动方案只有 3 个模型，模板扩充后在此补全为 8 个。
    for (const p of merged.apiProfiles) {
      const tplModels = templateModelsByProvider(p.provider)
      if (!tplModels || tplModels.length === 0) continue
      const existing = new Set((p.models || []).map((m) => m.id))
      for (const tm of tplModels) {
        if (!existing.has(tm.id)) {
          p.models.push({ ...tm })
          existing.add(tm.id)
        }
      }
    }
  }
  // v2.4.3 模型参数修正（V4-Pro 官方参数 + 思考协议补齐）+ 数据版本升 6
  fixModelParams(merged.apiProfiles)
  if ((merged.dataVersion || 0) < 6) merged.dataVersion = 6
  return merged
}

/** 把 active profile 的连接字段镜像到顶层（调用方零改动） */
function mirrorActiveProfile(s) {
  const p = s.apiProfiles?.find((x) => x.id === s.activeProfileId) || s.apiProfiles?.[0]
  if (p) {
    s.baseUrl = p.baseUrl
    s.apiKey = p.apiKey
    s.model = p.activeModelId
  }
  return s
}

ipcMain.handle('settings:get', () => {
  const raw = store.get('settings')
  const migrated = mirrorActiveProfile(migrateSettings(raw))
  if (JSON.stringify(raw) !== JSON.stringify(migrated)) {
    store.set('settings', migrated)
  }
  return migrated
})

ipcMain.handle('settings:update', (event, updates) => {
  const s = migrateSettings(store.get('settings'))
  Object.assign(s, updates)
  store.set('settings', s)
  // 镜像（同一对象引用，store 中的值同步被覆盖）
  return mirrorActiveProfile(s)
})

// --- 方案工具：拉取模型列表 / 测试连接（主进程发请求，避免 CORS 与 Key 泄漏到页面）---
function profileById(id) {
  const p = store.get('settings').apiProfiles || []
  return p.find((x) => x.id === id) || null
}

/** {baseUrl}/models 的 URL（归一化：容忍 /chat/completions 结尾） */
function modelsUrl(baseUrl) {
  let base = String(baseUrl || '').trim().replace(/\/+$/, '')
  if (/\/chat\/completions$/i.test(base)) base = base.replace(/\/chat\/completions$/i, '')
  return base + '/models'
}

ipcMain.handle('profiles:fetchModels', async (event, profileId) => {
  const profile = profileById(profileId)
  if (!profile) return { ok: false, error: '方案不存在' }
  if (!profile.apiKey) return { ok: false, error: '该方案未配置 API Key' }
  try {
    const res = await fetch(modelsUrl(profile.baseUrl), {
      headers: { Authorization: `Bearer ${profile.apiKey}` },
      signal: AbortSignal.timeout(15000),
    })
    if (!res.ok) {
      const text = await res.text().catch(() => '')
      return { ok: false, error: `HTTP ${res.status}${text ? `: ${text.slice(0, 200)}` : ''}` }
    }
    const data = await res.json()
    const list = (data.data || []).map((m) => String(m.id || '')).filter(Boolean)
    return { ok: true, models: list }
  } catch (err) {
    return { ok: false, error: err.message || String(err) }
  }
})

ipcMain.handle('profiles:testConnection', async (event, profileId) => {
  const profile = profileById(profileId)
  if (!profile) return { ok: false, error: '方案不存在' }
  if (!profile.apiKey) return { ok: false, error: '该方案未配置 API Key' }
  try {
    const res = await fetch(modelsUrl(profile.baseUrl), {
      headers: { Authorization: `Bearer ${profile.apiKey}` },
      signal: AbortSignal.timeout(15000),
    })
    if (res.ok) return { ok: true, status: res.status }
    const text = await res.text().catch(() => '')
    return { ok: false, error: `HTTP ${res.status}${text ? `: ${text.slice(0, 200)}` : ''}` }
  } catch (err) {
    return { ok: false, error: err.message || String(err) }
  }
})

// --- 应用信息与更新检查 ---
const APP_REPO = 'Vertin-lichen/writer-assistant'

ipcMain.handle('app:getVersion', () => {
  return app.getVersion()
})

/** 读取打包内本地 CHANGELOG.md（联网检查更新失败时的离线兜底） */
ipcMain.handle('app:getLocalChangelog', () => {
  try {
    // 打包后 CHANGELOG.md 不在 asar 内（extraResources 之外），尝试从 dist 同级读取
    const candidates = [
      path.join(__dirname, '..', 'CHANGELOG.md'),   // 开发模式 / 打包后 resources/CHANGELOG.md
      path.join(process.resourcesPath || '', 'CHANGELOG.md'),  // 打包后 resources 目录
    ]
    for (const p of candidates) {
      if (fs.existsSync(p)) {
        return { ok: true, content: fs.readFileSync(p, 'utf-8') }
      }
    }
    return { ok: false, error: '未找到本地更新日志' }
  } catch (err) {
    return { ok: false, error: err.message || String(err) }
  }
})

/** 用系统浏览器打开外部链接（更新日志的 Releases 页面） */
ipcMain.handle('app:openExternal', (event, url) => {
  if (typeof url === 'string' && /^https?:\/\//.test(url)) {
    require('electron').shell.openExternal(url)
    return true
  }
  return false
})

/** 拉取 GitHub Releases 列表（仅取最新一条）；网络失败/仓库不存在时静默降级 */
ipcMain.handle('updates:check', async () => {
  try {
    const res = await fetch(`https://api.github.com/repos/${APP_REPO}/releases?per_page=5`, {
      headers: {
        'User-Agent': 'Writer-Assistant-Desktop',
        Accept: 'application/vnd.github+json',
      },
      signal: AbortSignal.timeout(10000),
    })
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` }
    const releases = await res.json()
    if (!Array.isArray(releases) || releases.length === 0) {
      return { ok: false, error: '暂无发布记录' }
    }
    const latest = releases[0]
    return {
      ok: true,
      latest: String(latest.tag_name || '').replace(/^v/, ''),
      body: latest.body || '',
      url: latest.html_url || '',
      publishedAt: latest.published_at || '',
    }
  } catch (err) {
    return { ok: false, error: err.message || String(err) }
  }
})
