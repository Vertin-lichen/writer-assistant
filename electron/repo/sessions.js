const { store, generateId } = require('../store')

// ===== 广播钩子（创作会话变更 → 渲染端 / 移动端实时同步）=====
// 与 chapters 的 setChapterBroadcast 同理：saveSession/createSession 成功后触发，
// main.js 据此向渲染端 send('sessions:changed', novelId)，桌面 WritingChat 监听刷新。
let sessionBroadcast = null
function setSessionBroadcast(cb) { sessionBroadcast = cb }
function emitSessionBroadcast(novelId) {
  if (typeof sessionBroadcast === 'function') {
    try { sessionBroadcast(novelId) } catch (e) { console.error('[sessions] broadcast error:', e) }
  }
}

// ===== 纯函数：核心业务逻辑（IPC / HTTP / WS 共用）=====
// 抽出于 v1.1 远程访问改造：IPC handler 薄包装，函数体供多入口复用
// 行为与原 IPC 实现完全一致，不破坏现有调用

/** 列出某小说下的所有会话（按 savedAt 倒序） */
function listSessionsByNovel(novelId) {
  const sessions = store.get('writingSessions', [])
  return sessions
    .filter((s) => s.novelId === novelId)
    .sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0))
}

/** 创建新会话 */
function createSession(payload) {
  const sessions = store.get('writingSessions', [])
  const session = {
    id: payload.id || `ws_${payload.novelId}_${Date.now()}`,
    novelId: payload.novelId,
    workspaceId: payload.workspaceId,
    title: payload.title || '新会话',
    type: payload.type || 'writing', // 'writing' | 'instruction'
    messages: [],
    mode: payload.type || 'writing',
    referencedItems: { chapters: [], cards: [], summaries: [] },
    createdAt: Date.now(),
    savedAt: Date.now(),
  }
  sessions.push(session)
  store.set('writingSessions', sessions)
  emitSessionBroadcast(session.novelId)
  return session
}

/** 保存（按 id upsert） */
function saveSession(session) {
  const sessions = store.get('writingSessions', [])
  const idx = sessions.findIndex((s) => s.id === session.id)
  if (idx >= 0) {
    sessions[idx] = { ...sessions[idx], ...session, savedAt: Date.now() }
  } else {
    // 兼容旧调用：若无 id，按 novelId 兜底
    const fallbackIdx = sessions.findIndex((s) => s.novelId === session.novelId)
    if (fallbackIdx >= 0) {
      sessions[fallbackIdx] = { ...sessions[fallbackIdx], ...session, savedAt: Date.now() }
    } else {
      sessions.push({
        ...session,
        id: session.id || `ws_${session.novelId}_${Date.now()}`,
        createdAt: Date.now(),
        savedAt: Date.now(),
      })
    }
  }
  store.set('writingSessions', sessions)
  emitSessionBroadcast(session.novelId)
  return true
}

/** 按 id 加载单条会话 */
function loadSession(id) {
  const sessions = store.get('writingSessions', [])
  // 新版按 id 查找；若没找到，按 novelId 兜底（兼容旧版调用）
  return sessions.find((s) => s.id === id) || sessions.find((s) => s.novelId === id) || null
}

/** 按 id 删除单条 */
function deleteSession(id) {
  let sessions = store.get('writingSessions', [])
  sessions = sessions.filter((s) => s.id !== id)
  store.set('writingSessions', sessions)
  return true
}

/** 重命名会话 */
function renameSession(id, title) {
  const sessions = store.get('writingSessions', [])
  const idx = sessions.findIndex((s) => s.id === id)
  if (idx >= 0) {
    sessions[idx].title = title
    sessions[idx].savedAt = Date.now()
    store.set('writingSessions', sessions)
    return true
  }
  return false
}

/** 清空某小说所有会话（向后兼容） */
function clearSessions(novelId) {
  let sessions = store.get('writingSessions', [])
  sessions = sessions.filter((s) => s.novelId !== novelId)
  store.set('writingSessions', sessions)
  return true
}

// ===== IPC 注册（薄包装，调用纯函数）=====

function registerSessionIpc(ipcMain) {
  // 列出某小说下的所有会话（按 savedAt 倒序）
  ipcMain.handle('sessions:listByNovel', (event, novelId) => listSessionsByNovel(novelId))

  // 创建新会话
  ipcMain.handle('sessions:create', (event, payload) => createSession(payload))

  // 保存（按 id upsert）
  ipcMain.handle('sessions:save', (event, session) => saveSession(session))

  // 按 id 加载单条会话
  ipcMain.handle('sessions:load', (event, id) => loadSession(id))

  // 按 id 删除单条
  ipcMain.handle('sessions:delete', (event, id) => deleteSession(id))

  // 重命名会话
  ipcMain.handle('sessions:rename', (event, id, title) => renameSession(id, title))

  // 清空某小说所有会话（向后兼容）
  ipcMain.handle('sessions:clear', (event, novelId) => clearSessions(novelId))
}

module.exports = {
  registerSessionIpc,
  // 广播钩子（创作会话实时同步）
  setSessionBroadcast,
  // 新增纯函数导出（供 HTTP/WS 远程访问复用）
  listSessionsByNovel,
  createSession,
  saveSession,
  loadSession,
  deleteSession,
  renameSession,
  clearSessions,
}
