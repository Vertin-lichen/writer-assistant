// Agent 日志系统（主进程）
// 存储：NDJSON 文件按天切分，userData/logs/agent-YYYY-MM-DD.jsonl
const path = require('path')
const fs = require('fs')
const { app } = require('electron')
const crypto = require('crypto')

let logDir = ''
let writeStreams = {}   // {date: WriteStream}
let initialized = false

const DEFAULT_SETTINGS = {
  enabled: true,
  logAgentCall: true,
  logToolCall: true,
  logCardChange: true,
  logChapterChange: true,
  logSessionEvent: true,
  verbose: false,
  retainDays: 30,
}

function initLogSystem(store) {
  logDir = path.join(app.getPath('userData'), 'logs')
  if (!fs.existsSync(logDir)) fs.mkdirSync(logDir, { recursive: true })
  initialized = true
  // 启动时清理过期日志
  try { cleanup() } catch (e) { console.warn('[agentLogs] cleanup failed:', e.message) }
}

function getSettingsFromStore(store) {
  const s = store.get('agentLogSettings', DEFAULT_SETTINGS)
  return { ...DEFAULT_SETTINGS, ...s }
}

function shouldLog(settings, type) {
  if (!settings.enabled) return false
  const map = {
    agent_call: 'logAgentCall',
    tool_call: 'logToolCall',
    card_change: 'logCardChange',
    chapter_change: 'logChapterChange',
    session_event: 'logSessionEvent',
    error: 'logSessionEvent', // 错误归到 session_event 设置
  }
  const key = map[type] || 'logSessionEvent'
  return settings[key] !== false
}

function getStream(date) {
  if (writeStreams[date]) return writeStreams[date]
  const file = path.join(logDir, `agent-${date}.jsonl`)
  const stream = fs.createWriteStream(file, { flags: 'a' })
  writeStreams[date] = stream
  return stream
}

function writeEntry(store, entry) {
  if (!initialized) return false
  const settings = getSettingsFromStore(store)
  if (!shouldLog(settings, entry.type)) return false

  // 非 verbose 模式不存完整内容
  if (!settings.verbose) {
    const trimmed = { ...entry }
    delete trimmed.messages
    delete trimmed.response
    delete trimmed.reasoning
    delete trimmed.toolArgs
    if (trimmed.toolResult && typeof trimmed.toolResult === 'string' && trimmed.toolResult.length > 500) {
      trimmed.toolResult = trimmed.toolResult.slice(0, 500) + '…(截断)'
    }
    if (trimmed.before && JSON.stringify(trimmed.before).length > 5000) {
      trimmed.before = { _note: '已截断', preview: JSON.stringify(trimmed.before).slice(0, 5000) }
    }
    if (trimmed.after && JSON.stringify(trimmed.after).length > 5000) {
      trimmed.after = { _note: '已截断', preview: JSON.stringify(trimmed.after).slice(0, 5000) }
    }
    entry = trimmed
  }

  const date = new Date(entry.timestamp).toISOString().slice(0, 10)
  const stream = getStream(date)
  stream.write(JSON.stringify(entry) + '\n')
  return true
}

function query(store, filter = {}) {
  const files = fs.readdirSync(logDir)
    .filter((f) => f.startsWith('agent-') && f.endsWith('.jsonl'))
    .sort()
    .reverse()

  const result = []
  const limit = filter.limit || 200
  const offset = filter.offset || 0
  let skipped = 0

  outer: for (const file of files) {
    const fpath = path.join(logDir, file)
    const lines = fs.readFileSync(fpath, 'utf-8').split('\n').filter(Boolean)
    // 倒序读，最新优先
    for (let i = lines.length - 1; i >= 0; i--) {
      try {
        const entry = JSON.parse(lines[i])
        if (filter.type && entry.type !== filter.type) continue
        if (filter.sessionId && entry.sessionId !== filter.sessionId) continue
        if (filter.novelId && entry.novelId !== filter.novelId) continue
        if (filter.chapterId && entry.chapterId !== filter.chapterId) continue
        if (filter.workspaceId && entry.workspaceId !== filter.workspaceId) continue
        if (filter.from && entry.timestamp < filter.from) continue
        if (filter.to && entry.timestamp > filter.to) continue
        if (skipped < offset) { skipped++; continue }
        result.push(entry)
        if (result.length >= limit) break outer
      } catch {}
    }
  }
  return result
}

function getById(id) {
  const files = fs.readdirSync(logDir).filter((f) => f.startsWith('agent-'))
  for (const file of files) {
    const fpath = path.join(logDir, file)
    const lines = fs.readFileSync(fpath, 'utf-8').split('\n').filter(Boolean)
    for (let i = lines.length - 1; i >= 0; i--) {
      try {
        const entry = JSON.parse(lines[i])
        if (entry.id === id) return entry
      } catch {}
    }
  }
  return null
}

function getStats() {
  const files = fs.existsSync(logDir)
    ? fs.readdirSync(logDir).filter((f) => f.startsWith('agent-'))
    : []
  const stats = { total: 0, byType: {}, totalTokens: 0, totalCalls: 0, dateRange: null }
  let minTs = Infinity, maxTs = 0

  for (const file of files) {
    const fpath = path.join(logDir, file)
    const lines = fs.readFileSync(fpath, 'utf-8').split('\n').filter(Boolean)
    for (const line of lines) {
      try {
        const e = JSON.parse(line)
        stats.total++
        stats.byType[e.type] = (stats.byType[e.type] || 0) + 1
        if (e.usage) {
          stats.totalTokens += e.usage.totalTokens || 0
          stats.totalCalls++
        }
        if (e.timestamp < minTs) minTs = e.timestamp
        if (e.timestamp > maxTs) maxTs = e.timestamp
      } catch {}
    }
  }
  stats.dateRange = stats.total > 0 ? { from: minTs, to: maxTs } : null
  return stats
}

function cleanup() {
  const s = getSettingsFromStore({ get: (_, d) => d }) // 兜底默认值
  // 实际从 store 读取
  return null
}

function doCleanup(store) {
  const s = getSettingsFromStore(store)
  const cutoff = Date.now() - s.retainDays * 24 * 60 * 60 * 1000
  const files = fs.readdirSync(logDir).filter((f) => f.startsWith('agent-'))
  let removed = 0
  for (const file of files) {
    const fpath = path.join(logDir, file)
    const mtime = fs.statSync(fpath).mtimeMs
    if (mtime < cutoff) {
      fs.unlinkSync(fpath)
      removed++
    }
  }
  return removed
}

function clearAll() {
  const files = fs.readdirSync(logDir).filter((f) => f.startsWith('agent-'))
  for (const f of files) {
    const fpath = path.join(logDir, f)
    try { fs.unlinkSync(fpath) } catch {}
  }
  // 关闭所有流
  for (const date of Object.keys(writeStreams)) {
    try { writeStreams[date].end() } catch {}
  }
  writeStreams = {}
  return true
}

function exportLogs(filter = {}) {
  const entries = query(null, { ...filter, limit: 10000 })
  const exportPath = path.join(app.getPath('userData'), `agent-logs-export-${Date.now()}.json`)
  fs.writeFileSync(exportPath, JSON.stringify(entries, null, 2))
  return exportPath
}

function genLogId() {
  return `log_${Date.now()}_${crypto.randomBytes(6).toString('hex')}`
}

function hashPrompt(prompt) {
  if (!prompt) return undefined
  return crypto.createHash('md5').update(prompt).digest('hex').slice(0, 12)
}

function registerAgentLogsIpc(ipcMain, store) {
  ipcMain.handle('agentLogs:list', async (event, filter) => query(store, filter || {}))
  ipcMain.handle('agentLogs:get', async (event, id) => getById(id))
  ipcMain.handle('agentLogs:stats', async () => getStats())
  ipcMain.handle('agentLogs:export', async (event, filter) => exportLogs(filter || {}))
  ipcMain.handle('agentLogs:cleanup', async () => {
    const removed = doCleanup(store)
    return removed
  })
  ipcMain.handle('agentLogs:clearAll', async () => clearAll())
  ipcMain.handle('agentLogs:getSettings', async () => getSettingsFromStore(store))
  ipcMain.handle('agentLogs:updateSettings', async (event, updates) => {
    const current = getSettingsFromStore(store)
    const next = { ...current, ...updates }
    store.set('agentLogSettings', next)
    return next
  })
  ipcMain.handle('agentLogs:write', async (event, entry) => {
    return writeEntry(store, {
      id: entry.id || genLogId(),
      timestamp: entry.timestamp || Date.now(),
      ...entry,
    })
  })
}

module.exports = {
  initLogSystem,
  registerAgentLogsIpc,
  writeEntry,
  genLogId,
  hashPrompt,
}
