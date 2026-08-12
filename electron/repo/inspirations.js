const path = require('path')
const fs = require('fs')
const { app } = require('electron')
const { store, generateId } = require('../store')

// ===== 灵感笔记：元数据存 store，正文外迁到文件 =====
// 路径约定：userData/novels/<novelId>/inspirations/<id>.md

function inspirationsDir(novelId) {
  return path.join(app.getPath('userData'), 'novels', novelId, 'inspirations')
}

function contentPath(novelId, id) {
  return path.join(inspirationsDir(novelId), `${id}.md`)
}

/** 原子写：tmp + rename，防半截写入（与章节一致） */
function writeContent(novelId, id, content) {
  fs.mkdirSync(inspirationsDir(novelId), { recursive: true })
  const file = contentPath(novelId, id)
  const tmp = file + '.tmp'
  fs.writeFileSync(tmp, content, 'utf-8')
  fs.renameSync(tmp, file)
}

function readContent(novelId, id) {
  try {
    return fs.readFileSync(contentPath(novelId, id), 'utf-8')
  } catch {
    return ''
  }
}

function removeInspirationFiles(novelId) {
  fs.rmSync(inspirationsDir(novelId), { recursive: true, force: true })
}

/** store 中的记录（含 content 时剔除）→ 元数据 */
function toMeta(n) {
  const { content, ...meta } = n
  return meta
}

// ===== 纯函数：核心业务逻辑（IPC / HTTP / WS 共用）=====
// 抽出于 v1.1 远程访问改造：IPC handler 薄包装，函数体供多入口复用
// 行为与原 IPC 实现完全一致，不破坏现有调用

/** 元数据列表（不含正文），置顶优先、更新时间倒序 */
function listInspirations(novelId) {
  return store
    .get('inspirations', [])
    .filter((n) => n.novelId === novelId)
    .sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || b.updatedAt - a.updatedAt)
    .map(toMeta)
}

/** 单条完整（读正文文件） */
function getInspiration(id) {
  const n = store.get('inspirations', []).find((x) => x.id === id)
  if (!n) return null
  return { ...toMeta(n), content: readContent(n.novelId, n.id) }
}

/** 新建灵感笔记 */
function createInspiration(payload) {
  const list = store.get('inspirations', [])
  const note = {
    id: generateId(),
    novelId: payload.novelId,
    workspaceId: payload.workspaceId,
    title: String(payload.title || '未命名灵感'),
    tags: payload.tags || '',
    pinned: !!payload.pinned,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  }
  list.push(note)
  store.set('inspirations', list)
  if (payload.content) writeContent(note.novelId, note.id, String(payload.content))
  return note
}

/** 更新（title/tags/pinned/content 均可） */
function updateInspiration(id, updates) {
  const list = store.get('inspirations', [])
  const note = list.find((x) => x.id === id)
  if (!note) return null
  if (typeof updates.title === 'string') note.title = updates.title
  if (typeof updates.tags === 'string') note.tags = updates.tags
  if (typeof updates.pinned === 'boolean') note.pinned = updates.pinned
  if (typeof updates.content === 'string') {
    writeContent(note.novelId, note.id, updates.content)
  }
  note.updatedAt = Date.now()
  store.set('inspirations', list)
  return toMeta(note)
}

/** 删除（连带正文文件） */
function deleteInspiration(id) {
  const list = store.get('inspirations', [])
  const note = list.find((x) => x.id === id)
  if (note) {
    try { fs.rmSync(contentPath(note.novelId, note.id), { force: true }) } catch {}
  }
  store.set('inspirations', list.filter((x) => x.id !== id))
  return true
}

/** 按标题/标签检索（供 AI 工具与页面搜索） */
function searchInspirations(workspaceId, keyword) {
  const kw = String(keyword || '').trim().toLowerCase()
  const list = store.get('inspirations', [])
  const filtered = list.filter((n) => {
    if (kw && !n.title.toLowerCase().includes(kw) && !(n.tags || '').toLowerCase().includes(kw)) {
      return false
    }
    return true
  })
  return filtered
    .sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || b.updatedAt - a.updatedAt)
    .map((n) => ({ ...toMeta(n), content: readContent(n.novelId, n.id) }))
}

// ===== IPC 注册（薄包装，调用纯函数）=====

function registerInspirationIpc(ipcMain) {
  // 元数据列表（不含正文），置顶优先、更新时间倒序
  ipcMain.handle('inspirations:list', (event, novelId) => listInspirations(novelId))

  // 单条完整（读正文文件）
  ipcMain.handle('inspirations:get', (event, id) => getInspiration(id))

  // 新建
  ipcMain.handle('inspirations:create', (event, payload) => createInspiration(payload))

  // 更新（title/tags/pinned/content 均可）
  ipcMain.handle('inspirations:update', (event, id, updates) => updateInspiration(id, updates))

  // 删除（连带正文文件）
  ipcMain.handle('inspirations:delete', (event, id) => deleteInspiration(id))

  // 按标题/标签检索（供 AI 工具与页面搜索）
  ipcMain.handle('inspirations:search', (event, workspaceId, keyword) => searchInspirations(workspaceId, keyword))
}

module.exports = {
  registerInspirationIpc,
  removeInspirationFiles,
  // 新增纯函数导出（供 HTTP/WS 远程访问复用）
  listInspirations,
  getInspiration,
  createInspiration,
  updateInspiration,
  deleteInspiration,
  searchInspirations,
}
