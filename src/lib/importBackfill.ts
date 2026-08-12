import type {
  AppSettings,
  ArcSummary,
  NovelChapter,
  Workspace,
} from '@/types'
import { chat } from '@/lib/api'
import {
  DEFAULT_BACKFILL_HIERARCHICAL_PROMPT,
  DEFAULT_BACKFILL_MAJOR_ARC_PROMPT,
  DEFAULT_BACKFILL_SUMMARY_PROMPT,
  renderPrompt,
} from './agent/defaultPrompts'

export interface BackfillProgress {
  total: number
  done: number
  current: string
  phase: 'hierarchical' | 'chapter_summary' | 'cards' | 'done'
}

export interface BackfillOptions {
  mode: 'new_only' | 'full' | 'range'
  range?: { from: number; to: number }
  autoAcceptSummaries: boolean
  autoAcceptCards: boolean
  minorArcInterval: number // 默认 5
  majorArcInterval: number // 默认 10
}

export const DEFAULT_BACKFILL_OPTIONS: BackfillOptions = {
  mode: 'new_only',
  autoAcceptSummaries: false,
  autoAcceptCards: false,
  minorArcInterval: 5,
  majorArcInterval: 10,
}

export async function backfillNovelMemory(
  settings: AppSettings,
  ws: Workspace,
  novelId: string,
  onProgress: (p: BackfillProgress) => void,
  signal: AbortSignal,
  options: Partial<BackfillOptions> = {},
): Promise<void> {
  // 过滤 undefined，避免覆盖默认值（JS 对象展开陷阱：undefined 会覆盖）
  const filteredOptions: Partial<BackfillOptions> = {}
  for (const [k, v] of Object.entries(options)) {
    if (v !== undefined) (filteredOptions as Record<string, unknown>)[k] = v
  }
  const opt = { ...DEFAULT_BACKFILL_OPTIONS, ...filteredOptions }
  const minor = opt.minorArcInterval || 5
  const major = opt.majorArcInterval || 10

  const allChapters = await window.api.chapters.getAll(novelId)
  if (allChapters.length === 0) {
    onProgress({ total: 0, done: 0, current: '无章节', phase: 'done' })
    return
  }

  // 1. 筛选目标章节
  let targets: NovelChapter[]
  if (opt.mode === 'new_only') {
    targets = allChapters.filter((c) => !c.summary)
  } else if (opt.mode === 'range' && opt.range) {
    targets = allChapters.filter(
      (c) => c.chapterNumber >= opt.range!.from && c.chapterNumber <= opt.range!.to,
    )
  } else {
    targets = allChapters
  }

  if (targets.length === 0) {
    onProgress({ total: 0, done: 0, current: '无待处理章节', phase: 'done' })
    return
  }

  // 2. 按 minor interval 分批处理（连续批次，便于卷总结）
  const batches: NovelChapter[][] = []
  for (let i = 0; i < targets.length; i += minor) {
    batches.push(targets.slice(i, i + minor))
  }

  const totalTasks = batches.length * 2 + targets.length
  let done = 0

  for (let bi = 0; bi < batches.length; bi++) {
    if (signal.aborted) break
    const batch = batches[bi]
    const batchStart = batch[0].chapterNumber
    const batchEnd = batch[batch.length - 1].chapterNumber

    onProgress({
      total: totalTasks,
      done,
      current: `生成第 ${batchStart}-${batchEnd} 章卷摘要`,
      phase: 'hierarchical',
    })

    // 获取前文已有 arc 作为上下文
    const prevArcs = await window.api.arcSummaries.list(novelId)
    const prevMinor = prevArcs
      .filter((a) => (a.level || 'minor') === 'minor' && a.toChapter < batchStart)
      .slice(-2)
    const prevMajor = prevArcs
      .filter((a) => a.level === 'major' && a.toChapter < batchStart)
      .slice(-1)

    // 获取现有卡片清单（供 AI 判断 create vs update）
    const existingCards = await window.api.storyCards.list(ws.id)
    const cardsBrief = existingCards
      .map((c) => {
        let fields = ''
        try {
          fields = Object.keys(JSON.parse(c.content || '{}')).join('/')
        } catch {}
        return `- ${c.type}·${c.name} (别名:${c.aliases || '无'}) 字段:${fields || '空'}`
      })
      .join('\n')

    // 一次调用同时生成 batchArc + 逐章摘要 + 卡片变更
    const batchText = batch
      .map((c) => `=== 第${c.chapterNumber}章《${c.title}》===\n${c.content.slice(0, 8000)}`)
      .join('\n\n')

    const prevMinorText = prevMinor.length > 0
      ? prevMinor.map((a) => `【前文 5 章卷·${a.fromChapter}-${a.toChapter}】${a.content}`).join('\n')
      : '（无）'
    const prevMajorText = prevMajor.length > 0
      ? prevMajor.map((a) => `【前文 10 章大卷·${a.fromChapter}-${a.toChapter}】${a.content}`).join('\n')
      : '（无）'

    const promptTemplate = settings.backfillHierarchicalPrompt || DEFAULT_BACKFILL_HIERARCHICAL_PROMPT
    const prompt = renderPrompt(promptTemplate, {
      batchCount: batchEnd - batchStart + 1,
      batchStart,
      batchEnd,
      prevMinorText,
      prevMajorText,
      cardsBrief: cardsBrief || '（暂无卡片）',
    })

    const res = await chat(
      settings,
      [
        { role: 'system', content: prompt },
        { role: 'user', content: batchText },
      ],
      {
        overrides: {
          responseMode: ws.policies.summaryMode,
          responseFormat: 'json_object',
          maxTokens: 8192,
        },
      },
    )

    const parsed = safeParse(res.content)
    if (!parsed) {
      console.error('回填批次解析失败:', res.content.slice(0, 500))
      done += 2 + batch.length
      continue
    }

    // 保存 minor arc（残章也保存但 content 包含说明）
    if (parsed.arc_summary) {
      await window.api.arcSummaries.add(
        novelId,
        batchStart,
        batchEnd,
        String(parsed.arc_summary),
        'minor',
      )
    }
    done++

    // 逐章保存摘要
    const chapterSummaries = (parsed.chapter_summaries || []) as Array<{
      chapter: number
      summary: string
    }>
    for (const cs of chapterSummaries) {
      const ch = batch.find((c) => c.chapterNumber === cs.chapter)
      if (!ch) continue

      onProgress({
        total: totalTasks,
        done,
        current: `保存第${cs.chapter}章摘要`,
        phase: 'chapter_summary',
      })

      if (opt.autoAcceptSummaries) {
        await window.api.chapters.update(ch.id, { summary: cs.summary })
      } else {
        await window.api.pendingUpdates.add([
          {
            workspaceId: ws.id,
            chapterId: ch.id,
            kind: 'chapter_summary' as const,
            payload: JSON.stringify({ kind: 'chapter_summary', summary: cs.summary }),
          },
        ])
      }
      done++
    }

    // 卡片变更
    const cardChanges = (parsed.card_changes || []) as unknown[]
    for (const raw of cardChanges) {
      const change = normalizeChange(raw)
      if (!change) continue

      if (opt.autoAcceptCards) {
        await applyCardChangeDirect(ws.id, change, batchStart)
      } else {
        const targetCh = batch.find((c) => c.chapterNumber === batchStart)
        if (targetCh) {
          await window.api.pendingUpdates.add([
            {
              workspaceId: ws.id,
              chapterId: targetCh.id,
              kind: 'card_change' as const,
              payload: JSON.stringify({ kind: 'card_change', change }),
            },
          ])
        }
      }
    }
    done++

    // 凑够 major（10章）时升级为大卷摘要
    if (batchEnd % major === 0) {
      onProgress({
        total: totalTasks,
        done,
        current: `生成第 ${batchEnd - major + 1}-${batchEnd} 章大卷摘要`,
        phase: 'hierarchical',
      })
      const decadeChapters = allChapters.filter(
        (c) => c.chapterNumber > batchEnd - major && c.chapterNumber <= batchEnd,
      )
      const decadeArc = await genMajorArc(settings, ws, decadeChapters, prevArcs)
      await window.api.arcSummaries.add(
        novelId,
        batchEnd - major + 1,
        batchEnd,
        decadeArc,
        'major',
      )
      done++
    }
  }

  onProgress({ total: totalTasks, done, current: '', phase: 'done' })
}

async function genMajorArc(
  settings: AppSettings,
  ws: Workspace,
  decadeChapters: NovelChapter[],
  prevArcs: ArcSummary[],
): Promise<string> {
  const minorArcs = prevArcs.filter((a) => (a.level || 'minor') === 'minor').slice(-2)
  const summaries = decadeChapters
    .map((c) => `第${c.chapterNumber}章《${c.title}》：${c.summary || '(无摘要)'}`)
    .join('\n')

  const promptTemplate = settings.backfillMajorArcPrompt || DEFAULT_BACKFILL_MAJOR_ARC_PROMPT
  const prompt = renderPrompt(promptTemplate, {
    decadeCount: decadeChapters.length,
    minorArcsText: minorArcs.map((a) => `第${a.fromChapter}-${a.toChapter}章：${a.content}`).join('\n'),
    summariesText: summaries,
  })

  const res = await chat(settings, [{ role: 'user', content: prompt }], {
    overrides: { responseMode: ws.policies.summaryMode, maxTokens: 1024 },
  })

  return res.content.trim()
}

/**
 * 为单个章节生成摘要（独立于批量回填）
 * 用于：手动添加章节后、或导入后单章摘要缺失时
 * 修复 BUG：让 settings.backfillSummaryPrompt 字段真正被代码引用
 */
export async function backfillSingleChapterSummary(
  settings: AppSettings,
  ws: Workspace,
  chapter: NovelChapter,
): Promise<string> {
  const promptTemplate = settings.backfillSummaryPrompt || DEFAULT_BACKFILL_SUMMARY_PROMPT
  const res = await chat(settings, [
    { role: 'system', content: promptTemplate },
    { role: 'user', content: `第${chapter.chapterNumber}章《${chapter.title}》\n\n${chapter.content.slice(0, 8000)}` },
  ], {
    overrides: { responseMode: ws.policies.summaryMode, maxTokens: 512 },
  })
  return res.content.trim()
}

// 直接落库卡片变更（autoAcceptCards=true 时）
async function applyCardChangeDirect(
  workspaceId: string,
  change: CardChangeLike,
  chapterNumber: number,
): Promise<void> {
  const cards = await window.api.storyCards.list(workspaceId)
  const target = cards.find(
    (c) =>
      c.name === change.card ||
      c.aliases.split(',').map((s) => s.trim()).includes(change.card),
  )

  if (change.action === 'update' && target) {
    const oldObj = safeJson(target.content)
    const newObj = deepMerge(oldObj, change.patch ?? {})

    let newAliases = target.aliases
    if (change.aliases_add) {
      const set = new Set<string>()
      target.aliases.split(',').forEach((s) => {
        const t = s.trim()
        if (t) set.add(t)
      })
      change.aliases_add.split(',').forEach((s) => {
        const t = s.trim()
        if (t) set.add(t)
      })
      newAliases = Array.from(set).join(',')
    }

    await window.api.storyCards.update(
      target.id,
      {
        content: JSON.stringify(newObj, null, 2),
        aliases: newAliases,
        updatedAtChapter: chapterNumber,
      },
      { changeNote: change.note, chapterNumber },
    )
  } else if (change.action === 'create' && !target) {
    await window.api.storyCards.create(
      {
        workspaceId,
        type: (change.type as 'character' | 'scene' | 'setting' | 'timeline' | 'item')!,
        name: change.card,
        content: JSON.stringify(change.content, null, 2),
        firstAppearanceChapter: chapterNumber,
      },
      { changeNote: change.note, chapterNumber },
    )
  }
}

interface CardChangeLike {
  card: string
  action: 'create' | 'update'
  type?: string
  patch?: Record<string, unknown>
  content?: Record<string, unknown>
  aliases_add?: string
  note: string
}

function normalizeChange(raw: unknown): CardChangeLike | null {
  const r = raw as Partial<CardChangeLike>
  if (!r || typeof r.card !== 'string' || !r.card.trim()) return null
  if (r.action === 'update' && r.patch && typeof r.patch === 'object') {
    return {
      card: r.card,
      action: 'update',
      patch: r.patch as Record<string, unknown>,
      aliases_add: r.aliases_add,
      note: String(r.note ?? ''),
    }
  }
  if (r.action === 'create' && r.content && typeof r.content === 'object' && r.type) {
    return {
      card: r.card,
      action: 'create',
      type: r.type,
      content: r.content as Record<string, unknown>,
      note: String(r.note ?? ''),
    }
  }
  return null
}

function safeJson(text: string): Record<string, unknown> {
  try {
    return JSON.parse(text)
  } catch {
    return {}
  }
}

function deepMerge(
  target: Record<string, unknown>,
  patch: Record<string, unknown>,
): Record<string, unknown> {
  const out = { ...target }
  for (const [k, v] of Object.entries(patch)) {
    out[k] =
      v && typeof v === 'object' && !Array.isArray(v) && typeof out[k] === 'object' && out[k] !== null
        ? deepMerge(out[k] as Record<string, unknown>, v as Record<string, unknown>)
        : v
  }
  return out
}

function safeParse(text: string): {
  arc_summary?: string
  chapter_summaries?: Array<{ chapter: number; summary: string }>
  card_changes?: unknown[]
} | null {
  if (!text) return null
  try {
    const trimmed = text.trim()
    // 处理 ```json 包裹
    const cleaned = trimmed.startsWith('```')
      ? trimmed.replace(/^```(?:json)?\s*/, '').replace(/\s*```$/, '')
      : trimmed
    return JSON.parse(cleaned)
  } catch {
    return null
  }
}
