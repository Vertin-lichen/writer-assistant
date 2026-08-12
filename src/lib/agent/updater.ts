import type { AppSettings, CardChange, Novel, PendingUpdatePayload, Workspace } from '@/types'
import { chat } from '@/lib/api'
import { DEFAULT_UPDATER_PROMPT } from './defaultPrompts'

export async function proposeChapterUpdates(
  settings: AppSettings,
  ws: Workspace,
  novel: Novel,
  chapterNumber: number,
  chapterContent: string,
): Promise<PendingUpdatePayload[]> {
  const cards = await window.api.storyCards.list(ws.id)
  // 展示既有卡片的字段结构，让 AI 沿用既有字段而非每次重起炉灶
  const cardsBrief = cards.length > 0
    ? cards.map((c) => {
        const fields = Object.keys(safeJson(c.content)).join('/')
        return `【${c.type}·${c.name}】(别名:${c.aliases || '无'}) 字段:${fields || '空'}\n${c.content}`
      }).join('\n')
    : '（暂无卡片）'

  const prompt = settings.updaterPrompt || DEFAULT_UPDATER_PROMPT
  const res = await chat(settings, [
    { role: 'system', content: prompt },
    { role: 'user', content:
      `【现有卡片】\n${cardsBrief}\n\n【第${chapterNumber}章正文】\n${chapterContent.slice(0, 30000)}` },
  ], { overrides: { responseMode: ws.policies.summaryMode, responseFormat: 'json_object', maxTokens: 4096 } })

  const parsed = safeParse(res.content)
  if (!parsed) throw new Error('更新草稿解析失败，可重试或跳过')

  const out: PendingUpdatePayload[] = []
  if (typeof parsed.chapter_summary === 'string' && parsed.chapter_summary.trim()) {
    out.push({ kind: 'chapter_summary', summary: parsed.chapter_summary.trim() })
  }
  for (const raw of Array.isArray(parsed.card_changes) ? parsed.card_changes : []) {
    const change = normalizeChange(raw)
    if (change) out.push({ kind: 'card_change', change })
  }
  return out
}

function normalizeChange(raw: unknown): CardChange | null {
  const r = raw as Partial<CardChange> & { aliases_add?: string }
  if (!r || typeof r.card !== 'string' || !r.card.trim()) return null
  if (r.action === 'update' && r.patch && typeof r.patch === 'object') {
    // 包含 aliases_add 字段（CardChange 接口扩展）
    const change: CardChange = { card: r.card, action: 'update', patch: r.patch, note: String(r.note ?? '') }
    if (r.aliases_add) (change as CardChange & { aliases_add?: string }).aliases_add = String(r.aliases_add)
    return change
  }
  if (r.action === 'create' && r.content && typeof r.content === 'object' && validType(r.type)) {
    const change: CardChange = {
      card: r.card, action: 'create', type: r.type, content: r.content,
      note: String(r.note ?? ''),
    }
    // create 时也可带 aliases
    if (typeof (r as { aliases?: string }).aliases === 'string') {
      (change as CardChange & { aliases?: string }).aliases = (r as { aliases: string }).aliases
    }
    return change
  }
  return null
}

function safeParse(text: string): Record<string, unknown> | null {
  try {
    const m = text.match(/\{[\s\S]*\}/)
    return m ? JSON.parse(m[0]) : null
  } catch { return null }
}

function safeJson(text: string): Record<string, unknown> {
  try { return JSON.parse(text) } catch { return {} }
}

function validType(t: unknown): t is CardChange['type'] {
  return ['character', 'scene', 'setting', 'timeline', 'item'].includes(String(t))
}
