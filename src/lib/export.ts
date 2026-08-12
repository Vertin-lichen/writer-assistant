import type { ArcSummary, Novel, NovelChapter, StoryCard } from '@/types'

export function exportAsMarkdown(
  novel: Novel,
  chapters: NovelChapter[],
  options?: { cards?: StoryCard[]; arcs?: ArcSummary[] },
): string {
  let result = `# ${novel.title}\n\n`
  const sorted = [...chapters].sort((a, b) => a.chapterNumber - b.chapterNumber)
  sorted.forEach((ch, i) => {
    if (i > 0) result += '\n---\n\n'
    result += `## ${ch.title}\n\n`
    result += `${ch.content}\n\n`
  })
  if (options?.cards && options.cards.length > 0) {
    result += '\n---\n\n# 设定集\n\n'
    for (const card of options.cards) {
      result += `## 【${card.type}】${card.name}\n\n`
      if (card.aliases) result += `> 别名：${card.aliases}\n\n`
      result += `${card.content}\n\n`
    }
  }
  if (options?.arcs && options.arcs.length > 0) {
    result += '\n---\n\n# 卷总结\n\n'
    for (const arc of options.arcs) {
      result += `### 第${arc.fromChapter}-${arc.toChapter}章\n\n${arc.content}\n\n`
    }
  }
  return result.trimEnd()
}

export function exportAsPlainText(
  novel: Novel,
  chapters: NovelChapter[],
  options?: { cards?: StoryCard[]; arcs?: ArcSummary[] },
): string {
  let result = `${novel.title}\n\n`
  const sorted = [...chapters].sort((a, b) => a.chapterNumber - b.chapterNumber)
  sorted.forEach((ch, i) => {
    if (i > 0) result += '\n--------\n\n'
    result += `${ch.title}\n\n`
    result += `${stripMarkdown(ch.content)}\n\n`
  })
  if (options?.cards && options.cards.length > 0) {
    result += '\n--------\n\n设定集\n\n'
    for (const card of options.cards) {
      result += `【${card.type}】${card.name}\n`
      if (card.aliases) result += `别名：${card.aliases}\n`
      result += `${stripMarkdown(card.content)}\n\n`
    }
  }
  if (options?.arcs && options.arcs.length > 0) {
    result += '\n--------\n\n卷总结\n\n'
    for (const arc of options.arcs) {
      result += `第${arc.fromChapter}-${arc.toChapter}章\n${stripMarkdown(arc.content)}\n\n`
    }
  }
  return result.trimEnd()
}

function stripMarkdown(text: string): string {
  return text
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/\*(.+?)\*/g, '$1')
    .replace(/~~(.+?)~~/g, '$1')
    .replace(/`(.+?)`/g, '$1')
    .replace(/```[\s\S]*?```/g, '')
    .replace(/\[(.+?)\]\(.+?\)/g, '$1')
    .replace(/^>\s+/gm, '')
    .replace(/^[-*]\s+/gm, '')
    .replace(/^\d+\.\s+/gm, '')
    .replace(/^---+$/gm, '')
    .trim()
}
