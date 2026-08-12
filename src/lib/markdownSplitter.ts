export interface SplitChapterPreview {
  title: string
  content: string
  charCount: number
}

const RULE_MD_HEADING = /^#{1,3}\s+(?=.*[章卷回])/m
const RULE_CN_CHAPTER = /^第[零〇一二三四五六七八九十百千万\d]+[章回节卷]/m
const RULE_SEPARATOR = /^---+$/m

export function splitMarkdown(text: string, targetChapterLength = 4000): SplitChapterPreview[] {
  const candidates = [splitByMdHeading, splitByCnChapter, splitBySeparator]
  for (const fn of candidates) {
    const parts = fn(text)
    if (parts.length > 1) return parts
  }
  return splitByLength(text, targetChapterLength)
}

function splitByMdHeading(text: string): SplitChapterPreview[] {
  return splitByRegex(text, /^(#{1,3}\s+.*[章卷回].*)$/gm, (m) => m[1].replace(/^#{1,3}\s+/, '').trim())
}

function splitByCnChapter(text: string): SplitChapterPreview[] {
  return splitByRegex(text, /^(第[零〇一二三四五六七八九十百千万\d]+[章回节卷][^\n]*)$/gm, (m) => m[1].trim())
}

function splitBySeparator(text: string): SplitChapterPreview[] {
  const blocks = text.split(/^---+$/m).map((s) => s.trim()).filter(Boolean)
  return blocks.map((b, i) => {
    const head = b.match(/^#{1,3}\s+(.*)/)
    return {
      title: head ? head[1].trim() : `第${i + 1}章`,
      content: head ? b.slice(head[0].length).trim() : b,
      charCount: b.length,
    }
  })
}

function splitByLength(text: string, target: number): SplitChapterPreview[] {
  const out: SplitChapterPreview[] = []
  for (let i = 0, n = 1; i < text.length; n++) {
    const slice = text.slice(i, i + target)
    out.push({ title: `第${n}章`, content: slice, charCount: slice.length })
    i += target
  }
  return out
}

function splitByRegex(text: string, re: RegExp, titleOf: (m: RegExpMatchArray) => string): SplitChapterPreview[] {
  const matches = [...text.matchAll(re)]
  if (matches.length === 0) return []
  const out: SplitChapterPreview[] = []
  for (let i = 0; i < matches.length; i++) {
    const start = matches[i].index!
    const end = i + 1 < matches.length ? matches[i + 1].index! : text.length
    const title = titleOf(matches[i])
    const body = text.slice(start + matches[i][0].length, end).trim()
    out.push({ title, content: body, charCount: body.length })
  }
  return out.filter((p) => p.content.length > 0)
}

export function mergeChapters(chapters: SplitChapterPreview[], index: number): SplitChapterPreview[] {
  if (index < 0 || index >= chapters.length - 1) return chapters
  const a = chapters[index]
  const b = chapters[index + 1]
  const content = `${a.content}\n\n${b.content}`
  return [
    ...chapters.slice(0, index),
    { title: a.title, content, charCount: content.length },
    ...chapters.slice(index + 2),
  ]
}

export function splitChapterAt(chapters: SplitChapterPreview[], index: number, offset: number): SplitChapterPreview[] {
  const ch = chapters[index]
  if (!ch || offset <= 0 || offset >= ch.content.length) return chapters
  const first = ch.content.slice(0, offset).trim()
  const second = ch.content.slice(offset).trim()
  return [
    ...chapters.slice(0, index),
    { title: ch.title, content: first, charCount: first.length },
    { title: `${ch.title}（续）`, content: second, charCount: second.length },
    ...chapters.slice(index + 1),
  ]
}

export function moveChapter(chapters: SplitChapterPreview[], index: number, dir: -1 | 1): SplitChapterPreview[] {
  const j = index + dir
  if (j < 0 || j >= chapters.length) return chapters
  const next = [...chapters]
  ;[next[index], next[j]] = [next[j], next[index]]
  return next
}

export function removeChapter(chapters: SplitChapterPreview[], index: number): SplitChapterPreview[] {
  return chapters.filter((_, i) => i !== index)
}

export function renameChapter(chapters: SplitChapterPreview[], index: number, title: string): SplitChapterPreview[] {
  return chapters.map((c, i) => (i === index ? { ...c, title } : c))
}
