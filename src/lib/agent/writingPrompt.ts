import type {
  Novel,
  Workspace,
  ArcSummary,
  NovelChapterMeta,
  StoryCard,
  AppSettings,
} from '@/types'
import {
  DEFAULT_WRITING_SYSTEM_PROMPT_BASE,
  DEFAULT_WRITING_MODE_GUIDE,
  renderPrompt,
} from './defaultPrompts'

export interface WritingPromptInput {
  novel: Novel
  workspace: Workspace
  arcSummaries: ArcSummary[]
  chapters: NovelChapterMeta[]
  cards: StoryCard[]
  mode: 'writing' | 'instruction'
  referencedItems: {
    chapters: number[]
    cards: string[]
    summaries: number[]
    inspirations?: string[]
  }
  readFullText: (chapterNumber: number) => Promise<string>
  readCard: (cardId: string) => StoryCard | undefined
  /** 读取灵感笔记全文（勾选/关键词触发时注入；默认不注入） */
  readInspirations?: (ids: string[]) => Promise<{ id: string; title: string; tags?: string; content: string }[]>
  /** 传入 settings 用于读取自定义提示词 */
  settings?: AppSettings
}

export async function buildWritingSystemPrompt(
  input: WritingPromptInput,
): Promise<string> {
  const { novel, workspace, arcSummaries, chapters, cards, mode, referencedItems, settings } = input

  // 故事主线（最近 2 个 5 章卷 + 1 个 10 章卷）
  const minorArcs = arcSummaries
    .filter((a) => (a.level || 'minor') === 'minor')
    .slice(-2)
  const majorArcs = arcSummaries
    .filter((a) => a.level === 'major')
    .slice(-1)
  const arcText = [
    ...majorArcs.map(
      (a) => `【10章卷·${a.fromChapter}-${a.toChapter}】${a.content}`,
    ),
    ...minorArcs.map(
      (a) => `【5章卷·${a.fromChapter}-${a.toChapter}】${a.content}`,
    ),
  ].join('\n')

  // 章节索引
  const chapterIndex = chapters
    .map(
      (c) =>
        `第${c.chapterNumber}章《${c.title}》${c.summary ? '：' + c.summary : ''}`,
    )
    .join('\n')

  // 引用的章节全文
  let refChapterText = ''
  if (referencedItems.chapters.length > 0) {
    const refChapters = await Promise.all(
      referencedItems.chapters.map(async (n) => {
        const ch = chapters.find((c) => c.chapterNumber === n)
        if (!ch) return ''
        const text = await input.readFullText(n)
        return `【引用·第${n}章《${ch.title}》全文】\n${text.slice(0, 8000)}`
      }),
    )
    refChapterText = refChapters.filter(Boolean).join('\n\n')
  }

  // 引用的章节摘要
  let refSummaryText = ''
  if (referencedItems.summaries.length > 0) {
    refSummaryText = referencedItems.summaries
      .map((n) => {
        const ch = chapters.find((c) => c.chapterNumber === n)
        return ch?.summary ? `第${n}章《${ch.title}》：${ch.summary}` : ''
      })
      .filter(Boolean)
      .join('\n')
    if (refSummaryText) refSummaryText = `【引用·章节摘要】\n${refSummaryText}`
  }

  // 引用的卡片
  let refCardText = ''
  if (referencedItems.cards.length > 0) {
    const refCards = referencedItems.cards
      .map((id) => input.readCard(id))
      .filter((c): c is StoryCard => !!c)
    if (refCards.length > 0) {
      refCardText = `【引用·设定卡片】\n${refCards
        .map(
          (c) =>
            `【${typeLabel(c.type)}·${c.name}】(别名:${c.aliases || '无'})\n${c.content}`,
        )
        .join('\n\n')}`
    }
  }

  // 引用的灵感笔记（自由访问模式注入全部；否则仅手动勾选/关键词触发时注入）
  let refInspirationText = ''
  const inspirationIds = referencedItems.inspirations || []
  if (inspirationIds.length > 0 && input.readInspirations) {
    const notes = await input.readInspirations(inspirationIds)
    if (notes.length > 0) {
      const freeAccess = !!settings?.inspirationFreeAccess
      const header = freeAccess
        ? `【灵感笔记·自由访问模式】以下为本作全部灵感笔记，你可以自由参考这些内容进行创作。如需修改/新增/删除灵感，可使用 create_inspiration / update_inspiration / delete_inspiration 工具（创作模式已开放写入权限）。`
        : `【引用·灵感笔记】（用户本次勾选或提及，以下为未定稿剧情想法，仅作讨论参考，不要直接写入正文）`
      refInspirationText = `${header}\n${notes
        .map(
          (n) =>
            `· 《${n.title}》${n.tags ? `（标签：${n.tags}）` : ''}\n${n.content}`,
        )
        .join('\n\n')}`
    }
  }

  // 自动命中卡片（基于最近章节内容）
  const recentText = chapters.slice(-3).map((c) => c.summary || '').join(' ')
  const hitCards = cards.filter(
    (c) =>
      c.pinned ||
      recentText.includes(c.name) ||
      c.aliases
        .split(',')
        .map((s) => s.trim())
        .some((a) => a && recentText.includes(a)),
  )
  const hitCardText =
    hitCards.length > 0
      ? `【自动注入·命中卡片】\n${hitCards
          .map((c) => `【${typeLabel(c.type)}·${c.name}】${c.content}`)
          .join('\n')}`
      : ''

  // 模式引导：读取自定义提示词，否则用默认值
  const modeGuideTemplate = settings?.writingModeGuide || DEFAULT_WRITING_MODE_GUIDE
  const modeLabel = mode === 'writing' ? '创作模式' : '指令模式'
  const modeGuide = renderPrompt(modeGuideTemplate, { mode, modeLabel })

  // 系统提示词头部：读取自定义提示词，否则用默认值
  const baseTemplate = settings?.writingSystemPromptBase || DEFAULT_WRITING_SYSTEM_PROMPT_BASE
  const baseText = renderPrompt(baseTemplate, {
    novelTitle: novel.title,
    workspaceName: workspace.name,
  })

  // 灵感自由访问覆盖说明（开启时覆盖默认提示词中"创作模式禁止修改灵感"的描述）
  const freeAccessHint = settings?.inspirationFreeAccess
    ? `\n# 灵感自由访问模式（已开启）\n用户已开启灵感自由访问：本作全部灵感笔记已注入上方上下文，你可自由参考这些内容进行创作。创作模式下同样允许使用 create_inspiration / update_inspiration / delete_inspiration 工具修改灵感笔记。`
    : ''

  return `${baseText}

# 故事概况
## 卷总结
${arcText || '（暂无）'}

## 章节索引
${chapterIndex || '（暂无章节）'}

${refChapterText}
${refSummaryText}
${refCardText}
${refInspirationText}
${hitCardText}
${modeGuide}${freeAccessHint}

# 工具调用规范
- 必须通过结构化工具调用接口（tool_calls）调用工具，严禁在回复正文中输出 <｜｜DSML｜｜...> 格式的工具调用文本
- 工具调用完成后，用一句话总结变更结果`
}

function typeLabel(t: StoryCard['type']): string {
  return {
    character: '角色',
    scene: '场景',
    setting: '设定',
    timeline: '时间线',
    item: '物品',
  }[t]
}
