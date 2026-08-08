import type { ArcSummary, NovelChapterMeta, StoryCard, Workspace } from '@/types'
import { countTokens, estimateTokens } from './tokens'

export interface AssembleInput {
  basePrompt: string
  workspace: Workspace
  outline: string
  recentMessages: { role: string; content: string }[]
  arcSummaries: ArcSummary[]
  chapters: NovelChapterMeta[]
  cards: StoryCard[]
  readFullText: (chapterNumber: number) => Promise<string>
}

export interface AssembleResult {
  systemPrompt: string
  hitCards: StoryCard[]
  usage: { total: number; trimmed: string[] }
}

export async function assembleContext(input: AssembleInput): Promise<AssembleResult> {
  const { workspace: ws, outline, recentMessages, arcSummaries, chapters, cards } = input
  const p = ws.policies

  const base = input.basePrompt

  const arcText = arcSummaries
    .map((a) => `【第${a.fromChapter}-${a.toChapter}章 卷总结】${a.content}`)
    .join('\n')
  const recentSummaries = chapters
    .filter((c) => c.summary)
    .slice(-p.recentSummaryWindow)
    .map((c) => `第${c.chapterNumber}章《${c.title}》：${c.summary}`)
    .join('\n')
  let storyline = [arcText, recentSummaries && `【最近章节摘要】\n${recentSummaries}`]
    .filter(Boolean).join('\n\n')

  const haystack = outline + '\n' + recentMessages.map((m) => m.content).join('\n')
  const hit = cards.filter((c) => !c.pinned && matchCard(c, haystack))
  const pinned = cards.filter((c) => c.pinned)
  const hitCards = [...pinned, ...hit]
  const cardsText = hitCards
    .map((c) => `【${typeLabel(c.type)}·${c.name}】${c.content}`)
    .join('\n')

  let fullText = ''
  if (p.fullTextChapters > 0 && chapters.length > 0) {
    const recent = chapters.slice(-p.fullTextChapters)
    const texts = await Promise.all(
      recent.map(async (c) => `【第${c.chapterNumber}章《${c.title}》全文】\n${await input.readFullText(c.chapterNumber)}`),
    )
    fullText = texts.join('\n\n')
  }

  const budget = p.contextTokenBudget
  const trimmed: string[] = []
  // 预算校验改用精确计数（tokenizer 已落地；estimateTokens 仅作快速预判）
  const fixedTokens = await countTokens(base) + await countTokens(cardsText) + await countTokens(outline)
  const storylineTokens = await countTokens(storyline)
  const fullTextTokens = await countTokens(fullText)
  if (fixedTokens + storylineTokens + fullTextTokens > budget) {
    if (fullText) { trimmed.push('全文层'); fullText = '' }
    if (fixedTokens + storylineTokens > budget) {
      storyline = await tailWithinBudget(storyline, Math.max(0, budget - fixedTokens))
      trimmed.push('故事主线层(截断)')
    }
  }

  const systemPrompt = [
    base,
    storyline && `# 故事主线\n${storyline}`,
    cardsText && `# 设定卡片\n${cardsText}`,
    fullText && `# 近期正文（保持文风连贯）\n${fullText}`,
  ].filter(Boolean).join('\n\n')

  return { systemPrompt, hitCards, usage: { total: await countTokens(systemPrompt), trimmed } }
}

function matchCard(card: StoryCard, haystack: string): boolean {
  if (haystack.includes(card.name)) return true
  return card.aliases.split(',').map((s) => s.trim()).filter(Boolean)
    .some((a) => haystack.includes(a))
}

/** 循环截断至预算内（精确计数；粗估预判加速，避免长文本频繁精算） */
async function tailWithinBudget(text: string, budget: number): Promise<string> {
  let cur = text
  while (cur.length > 0) {
    if (estimateTokens(cur) <= budget) {
      const exact = await countTokens(cur)
      if (exact <= budget) return cur
    }
    cur = cur.slice(Math.ceil(cur.length / 4))
  }
  return cur
}

function typeLabel(t: StoryCard['type']): string {
  return { character: '角色', scene: '场景', setting: '设定', timeline: '时间线', item: '物品' }[t]
}
