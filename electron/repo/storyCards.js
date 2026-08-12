const { store, generateId } = require('../store')
const { writeEntry, genLogId } = require('./agentLogs')

// ===== 纯函数：核心业务逻辑（IPC / HTTP / WS 共用）=====
// 抽出于 v1.1 远程访问改造：IPC handler 薄包装，函数体供多入口复用
// 行为与原 IPC 实现完全一致，不破坏现有调用

/** 卡片列表（按 updatedAt 倒序） */
function listStoryCards(workspaceId, type) {
  return store
    .get('storyCards', [])
    .filter((c) => c.workspaceId === workspaceId && (!type || c.type === type))
    .sort((a, b) => b.updatedAt - a.updatedAt)
}

/** 创建卡片；revisionMeta 可选：{ changeNote, chapterNumber } 传入则同步写 cardRevisions 留痕 */
function createStoryCard(card, revisionMeta) {
  const cards = store.get('storyCards', [])
  const newCard = {
    id: generateId(),
    workspaceId: card.workspaceId,
    type: card.type,
    name: card.name,
    aliases: card.aliases || '',
    content: card.content || '{}',
    pinned: false,
    firstAppearanceChapter: card.firstAppearanceChapter ?? null,
    updatedAtChapter: card.firstAppearanceChapter ?? null,
    version: 1,
    updatedAt: Date.now(),
  }
  cards.push(newCard)
  store.set('storyCards', cards)

  if (revisionMeta) {
    writeRevision(newCard.id, revisionMeta.chapterNumber, revisionMeta.changeNote, '', newCard.content)
  }

  // 日志埋点
  writeEntry(store, {
    id: genLogId(),
    timestamp: Date.now(),
    type: 'card_change',
    sessionId: (card._sessionId) || 'unknown',
    workspaceId: card.workspaceId,
    entityType: 'card',
    entityId: newCard.id,
    entityName: newCard.name,
    changeKind: 'create',
    after: { ...newCard, content: newCard.content.slice(0, 5000) },
    note: revisionMeta?.changeNote || 'AI 或用户创建',
  })
  return newCard
}

/** 更新卡片；revisionMeta 可选 */
function updateStoryCard(id, updates, revisionMeta) {
  const cards = store.get('storyCards', [])
  const card = cards.find((c) => c.id === id)
  if (!card) return null
  const before = { ...card }
  const oldContent = card.content
  if (updates.name !== undefined) card.name = updates.name
  if (updates.aliases !== undefined) card.aliases = updates.aliases
  if (updates.content !== undefined) card.content = updates.content
  if (updates.type !== undefined) card.type = updates.type
  if (updates.updatedAtChapter !== undefined) card.updatedAtChapter = updates.updatedAtChapter
  card.version += 1
  card.updatedAt = Date.now()
  store.set('storyCards', cards)

  if (revisionMeta) {
    writeRevision(card.id, revisionMeta.chapterNumber, revisionMeta.changeNote, oldContent, card.content)
  }

  // 日志埋点
  writeEntry(store, {
    id: genLogId(),
    timestamp: Date.now(),
    type: 'card_change',
    sessionId: updates._sessionId || 'unknown',
    workspaceId: card.workspaceId,
    entityType: 'card',
    entityId: id,
    entityName: card.name,
    changeKind: 'update',
    before: { ...before, content: before.content.slice(0, 5000) },
    after: { ...card, content: card.content.slice(0, 5000) },
    note: revisionMeta?.changeNote || '更新',
  })
  return card
}

/** 删除卡片（含修订历史清理） */
function deleteStoryCard(id) {
  const cards = store.get('storyCards', [])
  const card = cards.find((c) => c.id === id)
  const remaining = cards.filter((c) => c.id !== id)
  store.set('storyCards', remaining)
  // 修订历史一并清理
  let revs = store.get('cardRevisions', [])
  revs = revs.filter((r) => r.cardId !== id)
  store.set('cardRevisions', revs)

  // 日志埋点
  if (card) {
    writeEntry(store, {
      id: genLogId(),
      timestamp: Date.now(),
      type: 'card_change',
      sessionId: 'unknown',
      workspaceId: card.workspaceId,
      entityType: 'card',
      entityId: id,
      entityName: card.name,
      changeKind: 'delete',
      before: { ...card, content: card.content.slice(0, 5000) },
      note: '删除',
    })
  }
  return true
}

/** 设置/取消置顶 */
function setCardPinned(id, pinned) {
  const cards = store.get('storyCards', [])
  const card = cards.find((c) => c.id === id)
  if (card) {
    card.pinned = pinned
    store.set('storyCards', cards)
  }
  return card
}

/** 卡片修订历史列表 */
function listCardRevisions(cardId) {
  return store
    .get('cardRevisions', [])
    .filter((r) => r.cardId === cardId)
    .sort((a, b) => b.createdAt - a.createdAt)
}

/** 回滚到指定 revision：把 oldContent 写回卡片，并记一条新 revision */
function rollbackCard(cardId, revisionId) {
  const revs = store.get('cardRevisions', [])
  const target = revs.find((r) => r.id === revisionId)
  if (!target) return false
  const cards = store.get('storyCards', [])
  const card = cards.find((c) => c.id === cardId)
  if (!card) return false
  const currentContent = card.content
  card.content = target.oldContent
  card.version += 1
  card.updatedAt = Date.now()
  store.set('storyCards', cards)
  writeRevision(cardId, target.chapterNumber, `回滚到 ${target.changeNote}`, currentContent, card.content)

  // 日志埋点
  writeEntry(store, {
    id: genLogId(),
    timestamp: Date.now(),
    type: 'card_change',
    sessionId: 'unknown',
    workspaceId: card.workspaceId,
    entityType: 'card',
    entityId: cardId,
    entityName: card.name,
    changeKind: 'update',
    before: { content: currentContent.slice(0, 5000) },
    after: { content: card.content.slice(0, 5000) },
    note: `回滚到 revision ${revisionId}`,
  })
  return true
}

function writeRevision(cardId, chapterNumber, changeNote, oldContent, newContent) {
  const revs = store.get('cardRevisions', [])
  revs.push({
    id: generateId(),
    cardId,
    chapterNumber,
    changeNote,
    oldContent,
    newContent,
    createdAt: Date.now(),
  })
  store.set('cardRevisions', revs)
}

// ===== IPC 注册（薄包装，调用纯函数）=====

function registerStoryCardIpc(ipcMain) {
  ipcMain.handle('storyCards:list', (event, workspaceId, type) => listStoryCards(workspaceId, type))

  ipcMain.handle('storyCards:create', (event, card, revisionMeta) => createStoryCard(card, revisionMeta))

  ipcMain.handle('storyCards:update', (event, id, updates, revisionMeta) => updateStoryCard(id, updates, revisionMeta))

  ipcMain.handle('storyCards:delete', (event, id) => deleteStoryCard(id))

  ipcMain.handle('storyCards:setPinned', (event, id, pinned) => setCardPinned(id, pinned))

  ipcMain.handle('storyCards:revisions', (event, cardId) => listCardRevisions(cardId))

  ipcMain.handle('storyCards:rollback', (event, cardId, revisionId) => rollbackCard(cardId, revisionId))
}

module.exports = {
  registerStoryCardIpc,
  // 新增纯函数导出（供 HTTP/WS 远程访问复用）
  listStoryCards,
  createStoryCard,
  updateStoryCard,
  deleteStoryCard,
  setCardPinned,
  listCardRevisions,
  rollbackCard,
  writeRevision,
}
