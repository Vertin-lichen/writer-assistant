const path = require('path')
const fs = require('fs')
const { app } = require('electron')
const { store, generateId } = require('./store')
const { writeContent } = require('./repo/chapters')

const TARGET_DATA_VERSION = 4
const DEFAULT_POLICIES = {
  arcSummaryInterval: 5,
  minorArcInterval: 5,
  majorArcInterval: 10,
  recentSummaryWindow: 10,
  fullTextChapters: 1,
  contextTokenBudget: 30000,
  autoUpdateCards: false,
  writingMode: 'deep_think',
  summaryMode: 'fast',
}

/** 迁移前备份 writer-assistant-data.json（防线三） */
function backupDataFile(versionLabel) {
  const src = store.path // electron-store 数据文件绝对路径
  if (!fs.existsSync(src)) return null
  const dir = path.join(app.getPath('userData'), 'backup')
  fs.mkdirSync(dir, { recursive: true })
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const dest = path.join(dir, `writer-assistant-data-${versionLabel}-${stamp}.json`)
  fs.copyFileSync(src, dest)
  return dest
}

/**
 * 幂等迁移：v1 → v2 → v3
 * v1 → v2:
 * 1. 默认工作区（固定 ws_default）
 * 2. 每本小说 → 同名工作区；回写 novels.workspaceId / 关联对话 workspaceId
 * 3. 章节正文外迁到文件；补 summary / charCount；删除 store 中的 content
 *
 * v2 → v3:
 * 补齐 minorArcInterval / majorArcInterval 字段到所有工作区 policies
 */
function migrateIfNeeded() {
  const settings = store.get('settings')
  const version = settings.dataVersion || 1

  if (version >= TARGET_DATA_VERSION) return

  // === v1 → v2 ===
  if (version < 2) {
    const backupPath = backupDataFile('v1')
    console.log(`[migrate] data v${version} → v2, backup: ${backupPath}`)

    const workspaces = store.get('workspaces', [])

    // 1. 默认工作区（幂等）
    if (!workspaces.find((w) => w.id === 'ws_default')) {
      workspaces.push({
        id: 'ws_default',
        name: '默认工作区',
        policies: { ...DEFAULT_POLICIES },
        createdAt: Date.now(),
      })
    }

    // 2. 每本小说 → 同名工作区
    const novels = store.get('novels', [])
    const conversations = store.get('conversations', [])
    for (const novel of novels) {
      if (novel.workspaceId) continue
      const ws = {
        id: generateId(),
        name: novel.title,
        policies: { ...DEFAULT_POLICIES },
        createdAt: Date.now(),
      }
      workspaces.push(ws)
      novel.workspaceId = ws.id
      if (novel.sourceConversationId) {
        const conv = conversations.find((c) => c.id === novel.sourceConversationId)
        if (conv) conv.workspaceId = ws.id
      }
    }
    for (const conv of conversations) {
      if (conv.workspaceId === undefined) conv.workspaceId = 'ws_default'
    }

    // 3. 章节正文外迁到文件；补 summary / charCount
    const chapters = store.get('chapters', [])
    for (const ch of chapters) {
      if (typeof ch.content === 'string' && ch.content.length > 0) {
        writeContent(ch.novelId, ch.id, ch.content)
        ch.charCount = ch.content.length
      } else {
        ch.charCount = ch.charCount || 0
      }
      delete ch.content
      if (ch.summary === undefined) ch.summary = ''
    }

    store.set('workspaces', workspaces)
    store.set('novels', novels)
    store.set('conversations', conversations)
    store.set('chapters', chapters)
    store.set('settings', { ...settings, dataVersion: 2 })
    console.log('[migrate] v1 → v2 done')
  }

  // === v2 → v3：补齐 minorArcInterval / majorArcInterval 字段 ===
  const settingsV2 = store.get('settings')
  if ((settingsV2.dataVersion || 1) < 3) {
    const backupPath = backupDataFile('v2')
    console.log(`[migrate] data v2 → v3, backup: ${backupPath}`)

    const workspaces = store.get('workspaces', [])
    for (const ws of workspaces) {
      if (!ws.policies) ws.policies = { ...DEFAULT_POLICIES }
      if (ws.policies.minorArcInterval === undefined) {
        ws.policies.minorArcInterval = ws.policies.arcSummaryInterval || 5
      }
      if (ws.policies.majorArcInterval === undefined) {
        ws.policies.majorArcInterval = 10
      }
    }
    store.set('workspaces', workspaces)
    store.set('settings', { ...settingsV2, dataVersion: 3 })
    console.log('[migrate] v2 → v3 done')
  }

  // === v3 → v4：writingSessions 升级为多会话模型 ===
  const settingsV3 = store.get('settings')
  if ((settingsV3.dataVersion || 1) < 4) {
    const backupPath = backupDataFile('v3')
    console.log(`[migrate] data v3 → v4, backup: ${backupPath}`)

    const oldSessions = store.get('writingSessions', [])
    const newSessions = oldSessions.map((s) => {
      // 旧数据：按 novelId 单会话；升级为带 id 的多会话
      if (s.id) return s // 已是新格式
      return {
        id: `wc_${s.novelId}`, // 旧记录固定 id，便于回退后查找
        novelId: s.novelId,
        workspaceId: s.workspaceId,
        title: s.title || '默认会话',
        type: s.type || 'writing',
        messages: s.messages || [],
        mode: s.mode || 'writing',
        referencedItems: s.referencedItems || { chapters: [], cards: [], summaries: [] },
        createdAt: s.savedAt || Date.now(),
        savedAt: s.savedAt || Date.now(),
      }
    })
    store.set('writingSessions', newSessions)
    store.set('settings', { ...settingsV3, dataVersion: 4 })
    console.log('[migrate] v3 → v4 done')
  }
}

module.exports = { migrateIfNeeded, TARGET_DATA_VERSION }
