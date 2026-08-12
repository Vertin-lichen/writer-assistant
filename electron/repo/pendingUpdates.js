const { store, generateId } = require('../store')

function registerPendingUpdateIpc(ipcMain) {
  // status 可选：'pending' / 'accepted' / 'rejected' / 'edited'；省略返回全部
  ipcMain.handle('pendingUpdates:list', (event, workspaceId, status) => {
    return store
      .get('pendingUpdates', [])
      .filter((p) => p.workspaceId === workspaceId && (!status || p.status === status))
      .sort((a, b) => a.createdAt - b.createdAt)
  })

  // items: [{ workspaceId, chapterId, kind, payload }]
  ipcMain.handle('pendingUpdates:add', (event, items) => {
    const pendings = store.get('pendingUpdates', [])
    const now = Date.now()
    for (const it of items) {
      pendings.push({
        id: generateId(),
        workspaceId: it.workspaceId,
        chapterId: it.chapterId,
        kind: it.kind,
        payload: it.payload,
        status: 'pending',
        createdAt: now,
      })
    }
    store.set('pendingUpdates', pendings)
    return true
  })

  // setStatus：edited 时可带 editedPayload 覆盖 payload
  ipcMain.handle('pendingUpdates:setStatus', (event, id, status, editedPayload) => {
    const pendings = store.get('pendingUpdates', [])
    const p = pendings.find((x) => x.id === id)
    if (!p) return false
    p.status = status
    if (status === 'edited' && editedPayload !== undefined) p.payload = editedPayload
    store.set('pendingUpdates', pendings)
    return true
  })

  // 清空某章的待确认项（跳过本章用）；chapterId 省略则清空整个工作区已确认/已拒绝的
  ipcMain.handle('pendingUpdates:clear', (event, workspaceId, chapterId) => {
    let pendings = store.get('pendingUpdates', [])
    if (chapterId) {
      pendings = pendings.filter((p) => !(p.workspaceId === workspaceId && p.chapterId === chapterId))
    } else {
      pendings = pendings.filter((p) => p.workspaceId !== workspaceId)
    }
    store.set('pendingUpdates', pendings)
    return true
  })

  // 物理删除已 accepted/rejected 的（定期清理用）
  ipcMain.handle('pendingUpdates:prune', (event, workspaceId) => {
    let pendings = store.get('pendingUpdates', [])
    pendings = pendings.filter(
      (p) => p.workspaceId !== workspaceId || (p.status !== 'accepted' && p.status !== 'rejected'),
    )
    store.set('pendingUpdates', pendings)
    return true
  })
}

module.exports = { registerPendingUpdateIpc }
