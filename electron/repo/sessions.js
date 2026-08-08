const { store, generateId } = require('../store')

function registerSessionIpc(ipcMain) {
  // 列出某小说下的所有会话（按 savedAt 倒序）
  ipcMain.handle('sessions:listByNovel', (event, novelId) => {
    const sessions = store.get('writingSessions', [])
    return sessions
      .filter((s) => s.novelId === novelId)
      .sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0))
  })

  // 创建新会话
  ipcMain.handle('sessions:create', (event, payload) => {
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
    return session
  })

  // 保存（按 id upsert）
  ipcMain.handle('sessions:save', (event, session) => {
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
    return true
  })

  // 按 id 加载单条会话
  ipcMain.handle('sessions:load', (event, id) => {
    const sessions = store.get('writingSessions', [])
    // 新版按 id 查找；若没找到，按 novelId 兜底（兼容旧版调用）
    return sessions.find((s) => s.id === id) || sessions.find((s) => s.novelId === id) || null
  })

  // 按 id 删除单条
  ipcMain.handle('sessions:delete', (event, id) => {
    let sessions = store.get('writingSessions', [])
    sessions = sessions.filter((s) => s.id !== id)
    store.set('writingSessions', sessions)
    return true
  })

  // 重命名会话
  ipcMain.handle('sessions:rename', (event, id, title) => {
    const sessions = store.get('writingSessions', [])
    const idx = sessions.findIndex((s) => s.id === id)
    if (idx >= 0) {
      sessions[idx].title = title
      sessions[idx].savedAt = Date.now()
      store.set('writingSessions', sessions)
      return true
    }
    return false
  })

  // 清空某小说所有会话（向后兼容）
  ipcMain.handle('sessions:clear', (event, novelId) => {
    let sessions = store.get('writingSessions', [])
    sessions = sessions.filter((s) => s.novelId !== novelId)
    store.set('writingSessions', sessions)
    return true
  })
}

module.exports = { registerSessionIpc }
