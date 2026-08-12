const path = require('path')
const fs = require('fs')

async function parseNovelFile(filePath) {
  const ext = path.extname(filePath).toLowerCase().slice(1)
  const buffer = fs.readFileSync(filePath)

  if (ext === 'txt' || ext === 'md') {
    return buffer.toString('utf-8')
  }
  if (ext === 'docx') {
    const mammoth = require('mammoth')
    const result = await mammoth.convertToHtml({ buffer })
    return htmlToChapterText(result.value)
  }
  if (ext === 'doc') {
    const WordExtractor = require('word-extractor')
    const extractor = new WordExtractor()
    const doc = await extractor.extract(buffer)
    return doc.getBody()
  }
  throw new Error(`不支持的格式: .${ext}（支持 md/txt/docx/doc）`)
}

function htmlToChapterText(html) {
  return html
    .replace(/<h1[^>]*>([\s\S]*?)<\/h1>/gi, (_, t) => `\n# ${stripTags(t)}\n`)
    .replace(/<h2[^>]*>([\s\S]*?)<\/h2>/gi, (_, t) => `\n## ${stripTags(t)}\n`)
    .replace(/<h3[^>]*>([\s\S]*?)<\/h3>/gi, (_, t) => `\n### ${stripTags(t)}\n`)
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
}

function stripTags(s) {
  return s.replace(/<[^>]+>/g, '').trim()
}

function registerImportIpc(ipcMain, dialog, mainWindow) {
  ipcMain.handle('import:pickAndParse', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: '导入小说文件',
      filters: [{ name: '小说文档', extensions: ['md', 'txt', 'docx', 'doc'] }],
      properties: ['openFile', 'multiSelections'],
    })
    if (result.canceled || result.filePaths.length === 0) return null
    const files = []
    for (const p of result.filePaths) {
      try {
        files.push({ fileName: path.basename(p), text: await parseNovelFile(p) })
      } catch (err) {
        files.push({ fileName: path.basename(p), error: err.message })
      }
    }
    return files
  })
}

module.exports = { registerImportIpc, parseNovelFile }
