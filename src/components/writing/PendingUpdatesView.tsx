import { useState, useEffect } from 'react'
import type { PendingUpdate, PendingUpdatePayload, CardChange, StoryCard } from '@/types'
import { Button } from '../common/Button'
import { FieldDiff } from './FieldDiff'

interface Props {
  chapterId: string
  workspaceId: string
  onDone: () => void
  onSkip: () => void
}

export function PendingUpdatesView({ chapterId, workspaceId, onDone, onSkip }: Props) {
  const [updates, setUpdates] = useState<PendingUpdate[]>([])
  const [cards, setCards] = useState<StoryCard[]>([])
  const [loading, setLoading] = useState(true)
  const [chapterNumber, setChapterNumber] = useState(0)
  // 手动修改草稿：摘要以 textarea 直接改；卡片变更进 JSON 编辑模式
  const [summaryDrafts, setSummaryDrafts] = useState<Record<string, string>>({})
  const [changeDrafts, setChangeDrafts] = useState<Record<string, CardChange>>({})
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editJson, setEditJson] = useState('')
  const [editError, setEditError] = useState('')

  useEffect(() => {
    loadData()
  }, [])

  const loadData = async () => {
    setLoading(true)
    const [pending, allCards, ch] = await Promise.all([
      window.api.pendingUpdates.list(workspaceId, 'pending'),
      window.api.storyCards.list(workspaceId),
      window.api.chapters.get(chapterId),
    ])
    setUpdates(pending.filter((p) => p.chapterId === chapterId))
    setCards(allCards)
    setChapterNumber(ch?.chapterNumber ?? 0)
    setLoading(false)
  }

  const getSummary = (u: PendingUpdate, payload: Extract<PendingUpdatePayload, { kind: 'chapter_summary' }>) =>
    summaryDrafts[u.id] ?? payload.summary
  const getChange = (u: PendingUpdate, payload: Extract<PendingUpdatePayload, { kind: 'card_change' }>) =>
    changeDrafts[u.id] ?? payload.change

  const applyChange = async (change: CardChange) => {
    const target = cards.find((c) => c.name === change.card || c.aliases.split(',').includes(change.card))
    if (change.action === 'update' && target) {
      const oldObj = safeJson(target.content)
      const newObj = deepMerge(oldObj, change.patch ?? {})
      await window.api.storyCards.update(target.id, {
        content: JSON.stringify(newObj, null, 2),
        updatedAtChapter: chapterNumber,
      }, { changeNote: change.note, chapterNumber })
    } else if (change.action === 'create' && !target) {
      await window.api.storyCards.create({
        workspaceId, type: change.type!, name: change.card,
        content: JSON.stringify(change.content, null, 2),
        firstAppearanceChapter: chapterNumber,
      }, { changeNote: change.note, chapterNumber })
    }
  }

  const applyOne = async (u: PendingUpdate) => {
    const payload = JSON.parse(u.payload) as PendingUpdatePayload
    if (payload.kind === 'chapter_summary') {
      await window.api.chapters.update(chapterId, { summary: getSummary(u, payload) })
    } else {
      await applyChange(getChange(u, payload))
    }
    await window.api.pendingUpdates.setStatus(u.id, 'accepted')
  }

  const handleAcceptAll = async () => {
    for (const u of updates) {
      await applyOne(u)
    }
    onDone()
  }

  const handleAccept = async (id: string) => {
    const u = updates.find((x) => x.id === id)
    if (!u) return
    await applyOne(u)
    setUpdates((prev) => prev.filter((x) => x.id !== id))
  }

  const handleReject = async (id: string) => {
    await window.api.pendingUpdates.setStatus(id, 'rejected')
    setUpdates((prev) => prev.filter((x) => x.id !== id))
  }

  // —— 卡片变更编辑 ——
  const startEdit = (u: PendingUpdate, payload: Extract<PendingUpdatePayload, { kind: 'card_change' }>) => {
    const c = getChange(u, payload)
    setEditJson(JSON.stringify(c.action === 'update' ? c.patch ?? {} : c.content ?? {}, null, 2))
    setEditingId(u.id)
    setEditError('')
  }

  const saveEdit = (u: PendingUpdate, payload: Extract<PendingUpdatePayload, { kind: 'card_change' }>) => {
    try {
      const obj = JSON.parse(editJson)
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw new Error()
      const c = getChange(u, payload)
      const next: CardChange = c.action === 'update' ? { ...c, patch: obj } : { ...c, content: obj }
      setChangeDrafts((prev) => ({ ...prev, [u.id]: next }))
      setEditingId(null)
      setEditError('')
    } catch {
      setEditError('JSON 格式有误，需为对象')
    }
  }

  if (loading) return <div className="p-4 text-sm text-muted-foreground">加载中...</div>
  if (updates.length === 0) {
    return (
      <div className="space-y-3 p-4">
        <p className="text-sm text-muted-foreground">暂无待确认更新</p>
        <div className="flex gap-2">
          <Button variant="primary" size="sm" onClick={onDone}>完成确认</Button>
          <Button variant="ghost" size="sm" onClick={onSkip}>跳过本章</Button>
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-3 p-4">
      <h3 className="text-sm font-semibold">待确认更新（{updates.length}）</h3>
      <div className="max-h-80 space-y-3 overflow-y-auto">
        {updates.map((u) => {
          const payload = JSON.parse(u.payload) as PendingUpdatePayload
          return (
            <div key={u.id} className="rounded-lg border border-border p-3">
              {payload.kind === 'chapter_summary' ? (
                <div className="space-y-1">
                  <p className="text-xs font-medium">章节摘要（可编辑）</p>
                  <textarea
                    value={getSummary(u, payload)}
                    onChange={(e) => setSummaryDrafts((prev) => ({ ...prev, [u.id]: e.target.value }))}
                    className="h-20 w-full resize-none rounded-md border border-border bg-background px-2 py-1.5 text-xs"
                  />
                </div>
              ) : editingId === u.id ? (
                <div className="space-y-1.5">
                  <p className="text-xs font-medium">
                    编辑变更 · {payload.change.card}（{payload.change.action === 'update' ? 'patch' : 'content'} JSON）
                  </p>
                  <textarea
                    value={editJson}
                    onChange={(e) => setEditJson(e.target.value)}
                    className="h-40 w-full resize-none rounded-md border border-border bg-background px-2 py-1.5 font-mono text-xs"
                  />
                  {editError && <p className="text-xs text-destructive">{editError}</p>}
                  <div className="flex gap-1.5">
                    <Button variant="primary" size="sm" onClick={() => saveEdit(u, payload)}>保存修改</Button>
                    <Button variant="outline" size="sm" onClick={() => { setEditingId(null); setEditError('') }}>取消</Button>
                  </div>
                </div>
              ) : (
                <FieldDiff
                  card={cards.find((c) => c.name === payload.change.card)}
                  change={getChange(u, payload)}
                />
              )}
              {editingId !== u.id && (
                <div className="mt-2 flex gap-1.5">
                  <Button variant="primary" size="sm" onClick={() => handleAccept(u.id)}>接受</Button>
                  <Button variant="outline" size="sm" onClick={() => handleReject(u.id)}>拒绝</Button>
                  {payload.kind === 'card_change' && (
                    <Button variant="ghost" size="sm" onClick={() => startEdit(u, payload)}>编辑</Button>
                  )}
                </div>
              )}
            </div>
          )
        })}
      </div>
      <div className="flex gap-2 border-t border-border pt-3">
        <Button variant="primary" size="sm" onClick={handleAcceptAll}>全部接受</Button>
        <Button variant="outline" size="sm" onClick={onDone}>完成确认</Button>
        <Button variant="ghost" size="sm" onClick={onSkip}>跳过本章</Button>
      </div>
    </div>
  )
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
