const { store, generateId } = require('../store')
const { writeEntry, genLogId } = require('./agentLogs')

function registerStoryCardIpc(ipcMain) {
  ipcMain.handle('storyCards:list', (event, workspaceId, type) => {
    return store
      .get('storyCards', [])
      .filter((c) => c.workspaceId === workspaceId && (!type || c.type === type))
      .sort((a, b) => b.updatedAt - a.updatedAt)
  })

  // revisionMeta 可选：{ changeNote, chapterNumber } 传入则同步写 cardRevisions 留痕
  ipcMain.handle('storyCards:create', (event, card, revisionMeta) => {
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
  })

  ipcMain.handle('storyCards:update', (event, id, updates, revisionMeta) => {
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
  })

  ipcMain.handle('storyCards:delete', (event, id) => {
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
  })

  ipcMain.handle('storyCards:setPinned', (event, id, pinned) => {
    const cards = store.get('storyCards', [])
    const card = cards.find((c) => c.id === id)
    if (card) {
      card.pinned = pinned
      store.set('storyCards', cards)
    }
    return card
  })

  ipcMain.handle('storyCards:revisions', (event, cardId) => {
    return store
      .get('cardRevisions', [])
      .filter((r) => r.cardId === cardId)
      .sort((a, b) => b.createdAt - a.createdAt)
  })

  // 回滚到指定 revision：把 oldContent 写回卡片，并记一条新 revision
  ipcMain.handle('storyCards:rollback', (event, cardId, revisionId) => {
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
  })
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

module.exports = { registerStoryCardIpc }
