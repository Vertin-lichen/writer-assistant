import type { AppSettings, CardChange, Novel, PendingUpdatePayload, Workspace } from '@/types'
import { assembleContext } from './contextAssembler'
import { runBuilderLoop } from './agentLoop'
import { proposeChapterUpdates } from './updater'
import { chat } from '@/lib/api'
import { DEFAULT_ARC_SUMMARY_PROMPT } from './defaultPrompts'

export type SessionState = 'IDLE' | 'DRAFTING' | 'REVIEWING' | 'UPDATING' | 'CONFIRMING' | 'ERROR'

export class ChapterSession {
  state: SessionState = 'IDLE'
  draft = ''
  outline = ''
  chapterId: string | null = null
  hitCards: import('@/types').StoryCard[] = []
  private abort: AbortController | null = null
  private saveTimer: ReturnType<typeof setTimeout> | null = null

  constructor(
    private deps: {
      settings: AppSettings
      workspace: Workspace
      novel: Novel
      onState: (s: SessionState) => void
      onContent: (full: string) => void
      onReasoning: (full: string) => void
      onToolCall: (name: string) => void
      onError: (msg: string) => void
    },
  ) {}

  private set(s: SessionState) { this.state = s; this.deps.onState(s) }

  private autoSave() {
    if (this.saveTimer) clearTimeout(this.saveTimer)
    this.saveTimer = setTimeout(() => {
      // 旧版 WritingView 兼容调用：补足 WritingChatData 必填字段
      window.api.sessions.save({
        id: `wc_${this.deps.novel.id}`,
        novelId: this.deps.novel.id,
        workspaceId: this.deps.workspace.id,
        type: 'writing',
        title: '默认会话',
        messages: [],
        mode: 'writing',
        referencedItems: { chapters: [], cards: [], summaries: [] },
        savedAt: Date.now(),
      } as never)
    }, 1500)
  }

  async sendOutline(outline: string, rewriteInstruction?: string) {
    if (this.state !== 'IDLE' && this.state !== 'REVIEWING') return
    // 区分"改写当前章"与"开始新章"：仅传入 rewriteInstruction 时才是改写
    // 否则视为开始新章，必须重置 chapterId/draft/outline，避免新章覆盖旧章
    const isRewrite = !!rewriteInstruction
    if (!isRewrite && this.state === 'REVIEWING' && this.chapterId) {
      this.chapterId = null
      this.draft = ''
      this.outline = ''
    }
    this.outline = outline
    this.set('DRAFTING')
    this.abort = new AbortController()
    try {
      const { workspace: ws, novel, settings } = this.deps
      const [base, arcs, chapters, cards, recentMsgs] = await Promise.all([
        window.api.settings.get().then((s) => s.systemPrompt),
        window.api.arcSummaries.list(novel.id),
        window.api.chapters.list(novel.id),
        window.api.storyCards.list(ws.id),
        Promise.resolve([] as { role: string; content: string }[]),
      ])
      const ctx = await assembleContext({
        basePrompt: base, workspace: ws, outline, recentMessages: recentMsgs,
        arcSummaries: arcs, chapters, cards,
        readFullText: async (n) => {
          const all = await window.api.chapters.getAll(novel.id)
          return all.find((c) => c.chapterNumber === n)?.content ?? ''
        },
      })
      this.hitCards = ctx.hitCards
      const userPrompt = rewriteInstruction
        ? `【本章大纲】\n${outline}\n\n【上一稿】\n${this.draft}\n\n【改写要求】\n${rewriteInstruction}`
        : `【本章大纲】\n${outline}\n\n请根据大纲撰写本章正文。`
      this.draft = await runBuilderLoop(
        settings, ctx.systemPrompt, userPrompt, ws.id,
        { responseMode: ws.policies.writingMode, reasoningEffort: 'max' },
        {
          onContent: (c) => { this.draft = c; this.deps.onContent(c); this.autoSave() },
          onReasoning: this.deps.onReasoning,
          onToolCall: (c) => this.deps.onToolCall(c.function.name),
        },
        this.abort.signal,
      )
      this.set('REVIEWING')

      // AI 生成初稿后自动创建草稿章节
      if (!this.chapterId) {
        const chapterCount = (await window.api.chapters.list(novel.id)).length
        const meta = await window.api.chapters.add(
          novel.id,
          `第${chapterCount + 1}章（草稿）`,
          this.draft,
        )
        this.chapterId = meta.id
      } else {
        await window.api.chapters.update(this.chapterId, { content: this.draft })
      }
      this.autoSave()
    } catch (e) {
      const err = e instanceof Error ? e : new Error(String(e))
      if (err.name !== 'AbortError') { this.deps.onError(err.message); this.set('ERROR') }
      else this.set('REVIEWING')
    }
  }

  manualEdit(content: string) {
    if (this.state === 'REVIEWING') {
      this.draft = content
      this.autoSave()
      // 防抖保存到章节文件
      if (this.chapterId) {
        if (this.saveTimer) clearTimeout(this.saveTimer)
        this.saveTimer = setTimeout(() => {
          window.api.chapters.update(this.chapterId!, { content: this.draft })
        }, 2000)
      }
    }
  }

  async finalize() {
    if (this.state !== 'REVIEWING' || !this.draft.trim()) return
    this.set('UPDATING')
    try {
      const { workspace: ws, novel, settings } = this.deps
      let meta
      if (this.chapterId) {
        // 更新已存在的草稿章节
        const existing = await window.api.chapters.get(this.chapterId)
        await window.api.chapters.update(this.chapterId, {
          content: this.draft,
          title: (existing?.title || '').replace('（草稿）', ''),
        })
        meta = existing
      } else {
        // 兜底：新建章节
        meta = await window.api.chapters.add(novel.id, undefined, this.draft)
        this.chapterId = meta.id
      }
      const drafts = await proposeChapterUpdates(settings, ws, novel, meta!.chapterNumber, this.draft)
      await window.api.pendingUpdates.add(
        drafts.map((d) => ({ workspaceId: ws.id, chapterId: meta!.id, kind: d.kind, payload: JSON.stringify(d) })),
      )
      this.set('CONFIRMING')
    } catch (e) { this.deps.onError((e as Error).message); this.set('ERROR') }
  }

  async confirm() {
    if (this.state !== 'CONFIRMING' || !this.chapterId) return
    const { workspace: ws, novel, settings } = this.deps
    const pendings = await window.api.pendingUpdates.list(ws.id, 'pending')
    const mine = pendings.filter((p) => p.chapterId === this.chapterId)
    for (const p of mine) {
      if (p.status !== 'pending' && p.status !== 'edited') continue
      const payload = JSON.parse(p.payload) as PendingUpdatePayload
      if (payload.kind === 'chapter_summary') {
        await window.api.chapters.update(this.chapterId, { summary: payload.summary })
      } else {
        await applyCardChange(ws.id, payload.change, await chapterNumberOf(this.chapterId))
      }
      await window.api.pendingUpdates.setStatus(p.id, 'accepted')
    }
    await this.maybeArcSummary()
    this.reset()
  }

  async skip() {
    if (this.state !== 'CONFIRMING' || !this.chapterId) return
    await window.api.pendingUpdates.clear(this.deps.workspace.id, this.chapterId)
    this.reset()
  }

  private async maybeArcSummary() {
    const { workspace: ws, novel, settings } = this.deps
    const chapters = await window.api.chapters.list(novel.id)
    const interval = ws.policies.arcSummaryInterval
    if (chapters.length === 0 || chapters.length % interval !== 0) return
    const from = chapters.length - interval + 1
    const to = chapters.length
    const summaries = await window.api.storyTools.readChapterSummaries(ws.id, from, to)
    const arcPrompt = settings.arcSummaryPrompt || DEFAULT_ARC_SUMMARY_PROMPT(from, to)
    const res = await chat(settings, [
      { role: 'user', content: `${arcPrompt}\n${summaries}` },
    ], { overrides: { responseMode: ws.policies.summaryMode, maxTokens: 1024 } })
    await window.api.arcSummaries.add(novel.id, from, to, res.content, 'minor')
  }

  cancel() { this.abort?.abort() }

  private reset() {
    this.state = 'IDLE'
    this.draft = ''
    this.outline = ''
    this.chapterId = null
    this.deps.onState('IDLE')
    window.api.sessions.clear(this.deps.novel.id)
  }
}

async function chapterNumberOf(chapterId: string): Promise<number> {
  const ch = await window.api.chapters.get(chapterId)
  return ch?.chapterNumber ?? 0
}

function safeJson(text: string): Record<string, unknown> {
  try { return JSON.parse(text) } catch { return {} }
}

function deepMerge(target: Record<string, unknown>, patch: Record<string, unknown>): Record<string, unknown> {
  const out = { ...target }
  for (const [k, v] of Object.entries(patch)) {
    out[k] = (v && typeof v === 'object' && !Array.isArray(v) && typeof out[k] === 'object' && out[k] !== null)
      ? deepMerge(out[k] as Record<string, unknown>, v as Record<string, unknown>)
      : v
  }
  return out
}

async function applyCardChange(workspaceId: string, change: CardChange, chapterNumber: number) {
  const cards = await window.api.storyCards.list(workspaceId)
  const target = cards.find((c) => c.name === change.card || c.aliases.split(',').map((s) => s.trim()).includes(change.card))
  if (change.action === 'update' && target) {
    const oldObj = safeJson(target.content)
    const newObj = deepMerge(oldObj, change.patch ?? {})

    // 处理 aliases_add（新字段）：追加别名
    const changeExt = change as CardChange & { aliases_add?: string }
    let newAliases = target.aliases
    if (changeExt.aliases_add) {
      const set = new Set<string>()
      target.aliases.split(',').forEach((s) => { const t = s.trim(); if (t) set.add(t) })
      changeExt.aliases_add.split(',').forEach((s) => { const t = s.trim(); if (t) set.add(t) })
      newAliases = Array.from(set).join(',')
    }

    await window.api.storyCards.update(target.id, {
      content: JSON.stringify(newObj, null, 2),
      aliases: newAliases,
      updatedAtChapter: chapterNumber,
    }, { changeNote: change.note, chapterNumber })
  } else if (change.action === 'create' && !target) {
    // create 时也可携带 aliases 字段
    const changeExt = change as CardChange & { aliases?: string }
    await window.api.storyCards.create({
      workspaceId, type: change.type!, name: change.card,
      aliases: changeExt.aliases || '',
      content: JSON.stringify(change.content, null, 2),
      firstAppearanceChapter: chapterNumber,
    }, { changeNote: change.note, chapterNumber })
  }
}
