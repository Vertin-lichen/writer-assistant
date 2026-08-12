const { store } = require('../store')
const { readContent, onChapterChange } = require('./chapters')

let miniSearch = null
let searchIndexReady = false

function getSearchIndex() {
  if (searchIndexReady) return miniSearch
  const MiniSearch = require('minisearch')
  miniSearch = new MiniSearch({
    fields: ['title', 'content'],
    storeFields: ['title', 'chapterNumber', 'novelId'],
    tokenize: (text) => text.split(/[\s,，。、！？；：""''（）、\[\]{}【】\u4E00-\u9FFF]+/),
  })
  const chapters = store.get('chapters', [])
  for (const ch of chapters) {
    const content = readContent(ch.novelId, ch.id)
    miniSearch.add({
      id: ch.id,
      title: ch.title,
      content,
      chapterNumber: ch.chapterNumber,
      novelId: ch.novelId,
    })
  }
  searchIndexReady = true
  return miniSearch
}

function rebuildSearchIndex() {
  searchIndexReady = false
  getSearchIndex()
}

function registerStoryToolsIpc(ipcMain) {
  onChapterChange(() => { searchIndexReady = false })
  ipcMain.handle('storyTools:getOutline', (event, workspaceId) => {
    const novel = store.get('novels', []).find((n) => n.workspaceId === workspaceId)
    if (!novel) return '（本工作区还没有小说）'
    const arcs = store.get('arcSummaries', []).filter((a) => a.novelId === novel.id)
      .sort((a, b) => a.fromChapter - b.fromChapter)
    const chapters = store.get('chapters', []).filter((c) => c.novelId === novel.id)
      .sort((a, b) => a.chapterNumber - b.chapterNumber)
    const arcText = arcs.map((a) => `【${a.fromChapter}-${a.toChapter}章】${a.content}`).join('\n') || '（暂无卷总结）'
    const index = chapters.map((c) =>
      `第${c.chapterNumber}章《${c.title}》${c.summary ? '：' + c.summary : ''}`).join('\n')
    return `# 卷总结\n${arcText}\n\n# 章节索引\n${index}`
  })

  ipcMain.handle('storyTools:readChapter', (event, workspaceId, n) => {
    const novel = store.get('novels', []).find((n) => n.workspaceId === workspaceId)
    if (!novel) return '（本工作区还没有小说）'
    const chapters = store.get('chapters', []).filter((c) => c.novelId === novel.id)
      .sort((a, b) => a.chapterNumber - b.chapterNumber)
    const ch = chapters.find((c) => c.chapterNumber === n)
    if (!ch) return `（第${n}章不存在）`
    const content = readContent(ch.novelId, ch.id)
    return `# 第${ch.chapterNumber}章《${ch.title}》\n\n${content}`
  })

  ipcMain.handle('storyTools:readChapterSummaries', (event, workspaceId, from, to) => {
    const novel = store.get('novels', []).find((n) => n.workspaceId === workspaceId)
    if (!novel) return '（本工作区还没有小说）'
    const chapters = store.get('chapters', []).filter((c) => c.novelId === novel.id)
      .filter((c) => c.chapterNumber >= from && c.chapterNumber <= to)
      .sort((a, b) => a.chapterNumber - b.chapterNumber)
    return chapters.map((c) => `第${c.chapterNumber}章《${c.title}》${c.summary ? '：' + c.summary : '（无摘要）'}`).join('\n') || '（无章节）'
  })

  ipcMain.handle('storyTools:readCard', (event, workspaceId, name) => {
    const cards = store.get('storyCards', []).filter((c) => c.workspaceId === workspaceId)
    const card = cards.find((c) => c.name === name || c.aliases.split(',').map((s) => s.trim()).includes(name))
    if (!card) return `（未找到卡片：${name}）`
    return `【${card.type}·${card.name}】\n${card.content}`
  })

  ipcMain.handle('storyTools:listCards', (event, workspaceId, type) => {
    const cards = store.get('storyCards', []).filter((c) => c.workspaceId === workspaceId && (!type || c.type === type))
    if (cards.length === 0) return '（暂无卡片）'
    return cards.map((c) => `【${c.type}】${c.name}（${c.aliases}）`).join('\n')
  })

  ipcMain.handle('storyTools:listInspirations', (event, workspaceId) => {
    const notes = store.get('inspirations', []).filter((n) => n.workspaceId === workspaceId)
    if (notes.length === 0) return '（暂无灵感笔记）'
    return notes
      .sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || b.updatedAt - a.updatedAt)
      .map((n) => `${n.pinned ? '[置顶] ' : ''}《${n.title}》${n.tags ? `（标签：${n.tags}）` : ''} · 更新于 ${new Date(n.updatedAt).toLocaleString()}`)
      .join('\n')
  })

  ipcMain.handle('storyTools:readInspiration', (event, workspaceId, keyword) => {
    const kw = String(keyword || '').trim()
    const notes = store.get('inspirations', []).filter((n) => n.workspaceId === workspaceId)
    if (notes.length === 0) return '（暂无灵感笔记）'
    let hit = kw
      ? notes.find((n) => n.title === kw || (n.tags || '').split(',').map((s) => s.trim()).includes(kw))
        || notes.find((n) => n.title.includes(kw))
      : null
    if (!hit && kw) return `（未找到与「${kw}」匹配的灵感笔记，可用 list_inspirations 查看目录）`
    const target = hit || notes[0]
    const content = readContent(target.novelId, target.id) || '（空）'
    return `【灵感笔记·《${target.title}》】${target.tags ? `（标签：${target.tags}）` : ''}\n${content}`
  })

  ipcMain.handle('storyTools:searchStory', (event, workspaceId, keyword) => {
    const novel = store.get('novels', []).find((n) => n.workspaceId === workspaceId)
    if (!novel || !keyword) return '（无结果）'
    try {
      const index = getSearchIndex()
      const results = index.search(keyword, { prefix: true, fuzzy: 0.2, boost: { title: 2 } })
      const novelChapters = store.get('chapters', []).filter((c) => c.novelId === novel.id)
      const hits = results
        .filter((r) => r.novelId === novel.id || novelChapters.some((c) => c.id === r.id))
        .slice(0, 20)
        .map((r) => {
          const ch = novelChapters.find((c) => c.id === r.id)
          if (!ch) return ''
          const content = readContent(ch.novelId, ch.id)
          const idx = content.indexOf(keyword)
          const snippet = idx !== -1
            ? `…${content.slice(Math.max(0, idx - 60), idx + keyword.length + 60)}…`
            : content.slice(0, 120)
          return `第${ch.chapterNumber}章《${ch.title}》：${snippet}`
        })
        .filter(Boolean)
      return hits.length ? hits.join('\n') : '（无结果）'
    } catch {
      return '（检索出错）'
    }
  })
}

module.exports = { registerStoryToolsIpc, rebuildSearchIndex }
