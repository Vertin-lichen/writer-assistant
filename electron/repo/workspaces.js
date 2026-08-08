const { store, generateId } = require('../store')
const { readContent, writeContent } = require('./chapters')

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

function registerWorkspaceIpc(ipcMain) {
  ipcMain.handle('workspaces:list', () => {
    return store.get('workspaces', [])
  })

  // name 可选；novelTitle 传入时同步建一本同名小说并绑定（用于"新建工作区即开新书"）
  ipcMain.handle('workspaces:create', (event, name, novelTitle) => {
    const workspaces = store.get('workspaces', [])
    const ws = {
      id: generateId(),
      name: name || '新工作区',
      policies: { ...DEFAULT_POLICIES },
      createdAt: Date.now(),
    }
    workspaces.unshift(ws)
    store.set('workspaces', workspaces)

    if (novelTitle) {
      const novels = store.get('novels', [])
      novels.unshift({
        id: generateId(),
        title: novelTitle,
        workspaceId: ws.id,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      })
      store.set('novels', novels)
    }
    return ws
  })

  ipcMain.handle('workspaces:updatePolicies', (event, id, policies) => {
    const workspaces = store.get('workspaces', [])
    const ws = workspaces.find((w) => w.id === id)
    if (ws) {
      ws.policies = { ...ws.policies, ...policies }
      store.set('workspaces', workspaces)
    }
    return ws
  })

  ipcMain.handle('workspaces:rename', (event, id, name) => {
    const workspaces = store.get('workspaces', [])
    const ws = workspaces.find((w) => w.id === id)
    if (ws) {
      ws.name = name
      store.set('workspaces', workspaces)
    }
    return ws
  })

  // 深拷贝：小说+章节(含正文文件)+卷总结+卡片+对话与消息；不带 revisions/pending
  ipcMain.handle('workspaces:duplicate', async (event, workspaceId, newName) => {
    const ws = store.get('workspaces', []).find((w) => w.id === workspaceId)
    if (!ws) return null
    const copy = {
      id: generateId(),
      name: newName || `${ws.name} · 分支`,
      policies: { ...ws.policies },
      createdAt: Date.now(),
    }

    const novels = store.get('novels', [])
    const chapters = store.get('chapters', [])
    const cards = store.get('storyCards', [])
    const arcs = store.get('arcSummaries', [])
    const convs = store.get('conversations', [])
    const msgs = store.get('messages', [])
    const docs = store.get('documents', [])

    for (const novel of novels.filter((n) => n.workspaceId === workspaceId)) {
      const newNovelId = generateId()
      for (const ch of chapters.filter((c) => c.novelId === novel.id)) {
        const newChId = generateId()
        const content = readContent(novel.id, ch.id)
        chapters.push({ ...ch, id: newChId, novelId: newNovelId })
        if (content) writeContent(newNovelId, newChId, content)
      }
      for (const arc of arcs.filter((a) => a.novelId === novel.id)) {
        arcs.push({ ...arc, id: generateId(), novelId: newNovelId })
      }
      novels.push({ ...novel, id: newNovelId, workspaceId: copy.id })
    }

    for (const card of cards.filter((c) => c.workspaceId === workspaceId)) {
      cards.push({ ...card, id: generateId(), workspaceId: copy.id })
    }

    for (const conv of convs.filter((c) => c.workspaceId === workspaceId)) {
      const newConvId = generateId()
      for (const m of msgs.filter((m) => m.conversationId === conv.id)) {
        msgs.push({ ...m, id: generateId(), conversationId: newConvId })
      }
      for (const d of docs.filter((d) => d.conversationId === conv.id)) {
        docs.push({ ...d, id: generateId(), conversationId: newConvId })
      }
      convs.push({ ...conv, id: newConvId, workspaceId: copy.id })
    }

    store.set('workspaces', [...store.get('workspaces', []), copy])
    store.set('novels', novels)
    store.set('chapters', chapters)
    store.set('storyCards', cards)
    store.set('arcSummaries', arcs)
    store.set('conversations', convs)
    store.set('messages', msgs)
    store.set('documents', docs)
    return copy
  })

  // 删除工作区：级联删除其下小说/章节文件/卡片/对话/消息/卷总结/待确认
  ipcMain.handle('workspaces:delete', (event, id) => {
    if (id === 'ws_default') return false // 默认工作区不可删
    const { removeNovelFiles } = require('./chapters')
    const novels = store.get('novels', []).filter((n) => n.workspaceId !== id)
    const removedNovelIds = store.get('novels', []).filter((n) => n.workspaceId === id).map((n) => n.id)
    removedNovelIds.forEach((nid) => removeNovelFiles(nid))

    const chapters = store.get('chapters', []).filter((c) => !removedNovelIds.includes(c.novelId))
    const arcs = store.get('arcSummaries', []).filter((a) => !removedNovelIds.includes(a.novelId))
    const removedConvIds = store.get('conversations', []).filter((c) => c.workspaceId === id).map((c) => c.id)
    const conversations = store.get('conversations', []).filter((c) => c.workspaceId !== id)
    const messages = store.get('messages', []).filter((m) => !removedConvIds.includes(m.conversationId))
    const documents = store.get('documents', []).filter((d) => !removedConvIds.includes(d.conversationId))
    const cards = store.get('storyCards', []).filter((c) => c.workspaceId !== id)
    const pending = store.get('pendingUpdates', []).filter((p) => p.workspaceId !== id)

    store.set('workspaces', store.get('workspaces', []).filter((w) => w.id !== id))
    store.set('novels', novels)
    store.set('chapters', chapters)
    store.set('arcSummaries', arcs)
    store.set('conversations', conversations)
    store.set('messages', messages)
    store.set('documents', documents)
    store.set('storyCards', cards)
    store.set('pendingUpdates', pending)
    return true
  })
}

module.exports = { registerWorkspaceIpc, DEFAULT_POLICIES }
