const { store, generateId } = require('../store')

function registerArcSummaryIpc(ipcMain) {
  ipcMain.handle('arcSummaries:list', (event, novelId) => {
    return store
      .get('arcSummaries', [])
      .filter((a) => a.novelId === novelId)
      .sort((a, b) => a.fromChapter - b.fromChapter)
  })

  ipcMain.handle('arcSummaries:add', (event, novelId, fromChapter, toChapter, content, level) => {
    const arcs = store.get('arcSummaries', [])
    const arcLevel = (level === 'major' ? 'major' : 'minor') // 默认 minor，向后兼容
    // 同区间+同层级覆盖更新
    const existingIdx = arcs.findIndex(
      (a) => a.novelId === novelId && a.fromChapter === fromChapter && a.toChapter === toChapter
        && (a.level || 'minor') === arcLevel,
    )
    if (existingIdx >= 0) {
      arcs[existingIdx].content = content
      arcs[existingIdx].level = arcLevel
      arcs[existingIdx].createdAt = Date.now()
    } else {
      arcs.push({
        id: generateId(),
        novelId,
        fromChapter,
        toChapter,
        content,
        level: arcLevel,
        createdAt: Date.now(),
      })
    }
    store.set('arcSummaries', arcs)
    return arcs.find((a) => a.novelId === novelId && a.fromChapter === fromChapter && a.toChapter === toChapter
      && (a.level || 'minor') === arcLevel)
  })

  ipcMain.handle('arcSummaries:update', (event, id, content) => {
    const arcs = store.get('arcSummaries', [])
    const arc = arcs.find((a) => a.id === id)
    if (arc) {
      arc.content = content
      arc.createdAt = Date.now()
      store.set('arcSummaries', arcs)
    }
    return arc
  })

  ipcMain.handle('arcSummaries:delete', (event, id) => {
    let arcs = store.get('arcSummaries', [])
    arcs = arcs.filter((a) => a.id !== id)
    store.set('arcSummaries', arcs)
    return true
  })
}

module.exports = { registerArcSummaryIpc }
