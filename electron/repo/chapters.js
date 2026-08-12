const path = require('path')
const fs = require('fs')
const { app } = require('electron')
const { store, generateId } = require('../store')
const { writeEntry, genLogId } = require('./agentLogs')

let _onChapterChange = null
function onChapterChange(fn) { _onChapterChange = fn }

// 章节变更 → 广播到渲染端（小说列表自动刷新）
let _broadcast = null
function setChapterBroadcast(fn) { _broadcast = fn }
function notifyChange() {
  if (_onChapterChange) _onChapterChange()
  if (_broadcast) _broadcast()
}

// ===== 章节正文分片文件读写 =====
// 路径约定：userData/novels/<novelId>/chapters/<chapterId>.md

function chaptersDir(novelId) {
  return path.join(app.getPath('userData'), 'novels', novelId, 'chapters')
}

function contentPath(novelId, chapterId) {
  return path.join(chaptersDir(novelId), `${chapterId}.md`)
}

/** 原子写：tmp + rename，防半截写入 */
function writeContent(novelId, chapterId, content) {
  fs.mkdirSync(chaptersDir(novelId), { recursive: true })
  const file = contentPath(novelId, chapterId)
  const tmp = file + '.tmp'
  fs.writeFileSync(tmp, content, 'utf-8')
  fs.renameSync(tmp, file)
}

function readContent(novelId, chapterId) {
  try {
    return fs.readFileSync(contentPath(novelId, chapterId), 'utf-8')
  } catch {
    return ''
  }
}

/** 删除小说时连带清理目录 */
function removeNovelFiles(novelId) {
  fs.rmSync(path.join(app.getPath('userData'), 'novels', novelId), {
    recursive: true,
    force: true,
  })
}

function touchNovel(novelId) {
  const novels = store.get('novels', [])
  const novel = novels.find((n) => n.id === novelId)
  if (novel) {
    novel.updatedAt = Date.now()
    store.set('novels', novels)
  }
}

/** store 中的章节记录（含 content 时剔除）→ 元数据 */
function toMeta(ch) {
  const { content, ...meta } = ch
  return meta
}

// ===== 纯函数：核心业务逻辑（IPC / HTTP / WS 共用）=====
// 抽出于 v1.1 远程访问改造：IPC handler 薄包装，函数体供多入口复用
// 行为与原 IPC 实现完全一致，不破坏现有调用

/** 元数据列表（不含正文） */
function listChapters(novelId) {
  return store
    .get('chapters', [])
    .filter((c) => c.novelId === novelId)
    .sort((a, b) => a.chapterNumber - b.chapterNumber)
    .map(toMeta)
}

/** 单章完整（读正文文件） */
function getChapter(id) {
  const ch = store.get('chapters', []).find((c) => c.id === id)
  if (!ch) return null
  return { ...toMeta(ch), content: readContent(ch.novelId, ch.id) }
}

/** 整本完整（导出 / Updater 用） */
function getAllChapters(novelId) {
  return store
    .get('chapters', [])
    .filter((c) => c.novelId === novelId)
    .sort((a, b) => a.chapterNumber - b.chapterNumber)
    .map((c) => ({ ...toMeta(c), content: readContent(c.novelId, c.id) }))
}

/** 新增章节 */
function addChapter(novelId, title, content) {
  const chapters = store.get('chapters', [])
  const count = chapters.filter((c) => c.novelId === novelId).length
  const chapter = {
    id: generateId(),
    novelId,
    chapterNumber: count + 1,
    title: title || `第${count + 1}章`,
    summary: '',
    charCount: (content || '').length,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  }
  chapters.push(chapter)
  store.set('chapters', chapters)
  if (content) writeContent(novelId, chapter.id, content)
  touchNovel(novelId)
  notifyChange()

  // 日志埋点
  writeEntry(store, {
    id: genLogId(),
    timestamp: Date.now(),
    type: 'chapter_change',
    sessionId: 'unknown',
    novelId,
    entityType: 'chapter',
    entityId: chapter.id,
    entityName: chapter.title,
    changeKind: 'create',
    after: toMeta(chapter),
    note: `新增第${chapter.chapterNumber}章`,
  })
  return toMeta(chapter)
}

/** 更新章节 */
function updateChapter(id, updates) {
  const chapters = store.get('chapters', [])
  const ch = chapters.find((c) => c.id === id)
  if (!ch) return null
  const before = { ...toMeta(ch), content: updates.content !== undefined ? readContent(ch.novelId, ch.id).slice(0, 5000) : undefined }
  if (typeof updates.content === 'string') {
    writeContent(ch.novelId, ch.id, updates.content)
    ch.charCount = updates.content.length
  }
  if (updates.title !== undefined) ch.title = updates.title
  if (updates.summary !== undefined) ch.summary = updates.summary
  ch.updatedAt = Date.now()
  store.set('chapters', chapters)
  touchNovel(ch.novelId)
  notifyChange()

  // 日志埋点
  writeEntry(store, {
    id: genLogId(),
    timestamp: Date.now(),
    type: 'chapter_change',
    sessionId: updates._sessionId || 'unknown',
    novelId: ch.novelId,
    chapterId: id,
    entityType: 'chapter',
    entityId: id,
    entityName: ch.title,
    changeKind: 'update',
    before,
    after: toMeta(ch),
    note: '更新章节',
  })
  return toMeta(ch)
}

/** 删除章节 */
function deleteChapter(id) {
  const chapters = store.get('chapters', [])
  const ch = chapters.find((c) => c.id === id)
  const remaining = chapters.filter((c) => c.id !== id)
  if (ch) {
    fs.rmSync(contentPath(ch.novelId, ch.id), { force: true })
    remaining
      .filter((c) => c.novelId === ch.novelId)
      .sort((a, b) => a.chapterNumber - b.chapterNumber)
      .forEach((c, i) => { c.chapterNumber = i + 1 })
  }
  store.set('chapters', remaining)
  notifyChange()

  // 日志埋点
  if (ch) {
    writeEntry(store, {
      id: genLogId(),
      timestamp: Date.now(),
      type: 'chapter_change',
      sessionId: 'unknown',
      novelId: ch.novelId,
      chapterId: id,
      entityType: 'chapter',
      entityId: id,
      entityName: ch.title,
      changeKind: 'delete',
      before: toMeta(ch),
      note: '删除章节',
    })
  }
  return true
}

/** 从对话导入为章节（保留既有契约，正文写文件） */
function importFromConversation(conversationId, selectedMessageIds, targetNovelId) {
  const msgs = store.get('messages', [])
  const assistantMsgs = msgs
    .filter((m) => m.conversationId === conversationId && m.role === 'assistant' && selectedMessageIds.includes(m.id))
    .sort((a, b) => a.timestamp - b.timestamp)

  const novels = store.get('novels', [])
  const chapters = store.get('chapters', [])

  let novelId = targetNovelId
  let novel

  if (!novelId) {
    const conv = store.get('conversations', []).find((c) => c.id === conversationId)
    novel = {
      id: generateId(),
      title: conv ? conv.title : '导入的小说',
      sourceConversationId: conversationId,
      workspaceId: conv ? (conv.workspaceId || 'ws_default') : 'ws_default',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }
    novels.unshift(novel)
    novelId = novel.id
  } else {
    novel = novels.find((n) => n.id === novelId)
  }

  let chapterNum = chapters.filter((c) => c.novelId === novelId).length

  assistantMsgs.forEach((msg) => {
    chapterNum++
    const chapter = {
      id: generateId(),
      novelId,
      chapterNumber: chapterNum,
      title: `第${chapterNum}章`,
      summary: '',
      charCount: (msg.content || '').length,
      sourceMessageId: msg.id,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }
    chapters.push(chapter)
    if (msg.content) writeContent(novelId, chapter.id, msg.content)
  })

  if (novel) novel.updatedAt = Date.now()

  store.set('novels', novels)
  store.set('chapters', chapters)
  notifyChange()
  return novelId
}

// ===== IPC 注册（薄包装，调用纯函数）=====

function registerChapterIpc(ipcMain) {
  // 元数据列表（不含正文）
  ipcMain.handle('chapters:list', (event, novelId) => listChapters(novelId))

  // 单章完整（读正文文件）
  ipcMain.handle('chapters:get', (event, id) => getChapter(id))

  // 整本完整（导出 / Updater 用）
  ipcMain.handle('chapters:getAll', (event, novelId) => getAllChapters(novelId))

  ipcMain.handle('chapters:add', (event, novelId, title, content) => addChapter(novelId, title, content))

  ipcMain.handle('chapters:update', (event, id, updates) => updateChapter(id, updates))

  ipcMain.handle('chapters:delete', (event, id) => deleteChapter(id))

  // 从对话导入为章节（保留既有契约，正文写文件）
  ipcMain.handle('chapters:importFromConversation', (event, conversationId, selectedMessageIds, targetNovelId) =>
    importFromConversation(conversationId, selectedMessageIds, targetNovelId)
  )
}

module.exports = {
  registerChapterIpc,
  // 原有导出（保持向后兼容）
  readContent,
  writeContent,
  removeNovelFiles,
  chaptersDir,
  contentPath,
  onChapterChange,
  setChapterBroadcast,
  // 新增纯函数导出（供 HTTP/WS 远程访问复用）
  listChapters,
  getChapter,
  getAllChapters,
  addChapter,
  updateChapter,
  deleteChapter,
  importFromConversation,
}
