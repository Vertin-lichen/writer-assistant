import { useState, useEffect, useMemo } from 'react'
import { Plus, Search, Pin, PinOff, Trash2, History, ChevronDown, ChevronRight, Upload } from 'lucide-react'
import type { StoryCard, StoryCardType, CardRevision } from '@/types'
import { Button } from '../common/Button'
import { Input } from '../common/Input'
import { Dialog } from '../common/Dialog'
import { useStoryCards, cardTemplateJson } from '@/hooks/useStoryCards'
import { formatTime } from '@/lib/utils'
import { CardFormEditor } from './CardFormEditor'

interface Props {
  workspaceId: string | undefined
}

const TYPE_LABELS: Record<StoryCardType, string> = {
  character: '角色',
  scene: '场景',
  setting: '设定',
  timeline: '时间线',
  item: '物品',
}

const ALL_TYPES: StoryCardType[] = ['character', 'scene', 'setting', 'timeline', 'item']

export function StoryCardsView({ workspaceId }: Props) {
  const { cards, loadCards, createCard, updateCard, deleteCard, setPinned, loadRevisions, rollback, revisions } =
    useStoryCards(workspaceId)

  const [filter, setFilter] = useState<StoryCardType | 'all'>('all')
  const [keyword, setKeyword] = useState('')
  const [showCreate, setShowCreate] = useState(false)
  const [editing, setEditing] = useState<StoryCard | null>(null)

  useEffect(() => {
    loadCards()
  }, [loadCards])

  const filtered = useMemo(() => {
    return cards.filter((c) => {
      if (filter !== 'all' && c.type !== filter) return false
      if (keyword) {
        const k = keyword.toLowerCase()
        return (
          c.name.toLowerCase().includes(k) ||
          c.aliases.toLowerCase().includes(k) ||
          c.content.toLowerCase().includes(k)
        )
      }
      return true
    })
  }, [cards, filter, keyword])

  const grouped = useMemo(() => {
    const m: Record<StoryCardType, StoryCard[]> = { character: [], scene: [], setting: [], timeline: [], item: [] }
    filtered.forEach((c) => m[c.type].push(c))
    return m
  }, [filtered])

  if (!workspaceId) {
    return <div className="flex h-full items-center justify-center text-sm text-muted-foreground">请先选择工作区</div>
  }

  return (
    <div className="flex h-full flex-col">
      {/* 顶部工具栏 */}
      <div className="flex items-center gap-2 border-b border-border px-4 py-3">
        <div className="relative">
          <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder="搜索卡片..."
            className="w-56 pl-8"
          />
        </div>
        <select
          value={filter}
          onChange={(e) => setFilter(e.target.value as StoryCardType | 'all')}
          className="rounded-md border border-border bg-background px-3 py-2 text-sm"
        >
          <option value="all">全部类型</option>
          {ALL_TYPES.map((t) => (
            <option key={t} value={t}>{TYPE_LABELS[t]}</option>
          ))}
        </select>
        <div className="flex-1" />
        <Button variant="primary" size="sm" onClick={() => setShowCreate(true)}>
          <Plus size={14} className="mr-1" /> 新建卡片
        </Button>
      </div>

      {/* 卡片列表（按类型分组） */}
      <div className="flex-1 overflow-y-auto p-4">
        {filtered.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center text-muted-foreground">
            <p className="text-sm">暂无卡片</p>
            <p className="mt-1 text-xs">点击右上角新建，或在创作确认时由 AI 自动生成</p>
          </div>
        ) : (
          <div className="mx-auto max-w-4xl space-y-5">
            {ALL_TYPES.filter((t) => grouped[t].length > 0).map((t) => (
              <CardGroup
                key={t}
                type={t}
                cards={grouped[t]}
                revisions={revisions}
                onEdit={setEditing}
                onDelete={deleteCard}
                onTogglePin={setPinned}
                onLoadRevisions={loadRevisions}
                onRollback={rollback}
              />
            ))}
          </div>
        )}
      </div>

      {showCreate && (
        <CardEditDialog
          mode="create"
          onClose={() => setShowCreate(false)}
          onSave={async (type, name, aliases, content) => {
            await createCard(type, name, content, undefined, aliases)
            setShowCreate(false)
          }}
        />
      )}

      {editing && (
        <CardEditDialog
          mode="edit"
          card={editing}
          onClose={() => setEditing(null)}
          onSave={async (type, name, aliases, content) => {
            await updateCard(editing.id, { type, name, aliases, content })
            setEditing(null)
          }}
        />
      )}
    </div>
  )
}

function CardGroup({
  type,
  cards,
  revisions,
  onEdit,
  onDelete,
  onTogglePin,
  onLoadRevisions,
  onRollback,
}: {
  type: StoryCardType
  cards: StoryCard[]
  revisions: Record<string, CardRevision[]>
  onEdit: (c: StoryCard) => void
  onDelete: (id: string) => void
  onTogglePin: (id: string, pinned: boolean) => void
  onLoadRevisions: (cardId: string) => void
  onRollback: (cardId: string, revisionId: string) => void
}) {
  const [collapsed, setCollapsed] = useState(false)
  return (
    <div>
      <button
        onClick={() => setCollapsed((v) => !v)}
        className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-muted-foreground"
      >
        {collapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
        {TYPE_LABELS[type]}（{cards.length}）
      </button>
      {!collapsed && (
        <div className="grid grid-cols-2 gap-2">
          {cards.map((c) => (
            <CardItem
              key={c.id}
              card={c}
              revisions={revisions[c.id]}
              onEdit={() => onEdit(c)}
              onDelete={() => onDelete(c.id)}
              onTogglePin={(p) => onTogglePin(c.id, p)}
              onLoadRevisions={() => onLoadRevisions(c.id)}
              onRollback={(rid) => onRollback(c.id, rid)}
            />
          ))}
        </div>
      )}
    </div>
  )
}

function CardItem({
  card,
  revisions,
  onEdit,
  onDelete,
  onTogglePin,
  onLoadRevisions,
  onRollback,
}: {
  card: StoryCard
  revisions?: CardRevision[]
  onEdit: () => void
  onDelete: () => void
  onTogglePin: (pinned: boolean) => void
  onLoadRevisions: () => void
  onRollback: (revisionId: string) => void
}) {
  const [showHistory, setShowHistory] = useState(false)
  const name = (() => {
    try {
      const obj = JSON.parse(card.content)
      return obj['性格'] || obj['描述'] || obj['设定内容'] || obj['事件'] || ''
    } catch {
      return ''
    }
  })()

  return (
    <div className="group rounded-lg border border-border p-3 transition-colors hover:bg-accent/30">
      <div className="flex items-start gap-2">
        <button onClick={() => onTogglePin(!card.pinned)} className="mt-0.5 shrink-0" title={card.pinned ? '取消钉选' : '钉选'}>
          {card.pinned ? (
            <Pin size={14} className="text-primary" fill="currentColor" />
          ) : (
            <PinOff size={14} className="opacity-40 hover:opacity-100" />
          )}
        </button>
        <div className="min-w-0 flex-1 cursor-pointer" onClick={onEdit}>
          <div className="truncate text-sm font-medium">{card.name}</div>
          {name && <div className="truncate text-xs text-muted-foreground">{name}</div>}
          {card.aliases && (
            <div className="mt-0.5 truncate text-xs text-muted-foreground">别名：{card.aliases}</div>
          )}
        </div>
        <div className="flex shrink-0 items-center opacity-0 transition-opacity group-hover:opacity-60 hover:opacity-100">
          <button
            onClick={() => {
              setShowHistory((v) => !v)
              if (!revisions) onLoadRevisions()
            }}
            title="修订历史"
          >
            <History size={14} />
          </button>
          <button onClick={onDelete} title="删除" className="ml-1">
            <Trash2 size={14} className="text-destructive" />
          </button>
        </div>
      </div>

      {showHistory && (
        <div className="mt-2 max-h-40 overflow-y-auto border-t border-border pt-2 text-xs">
          {!revisions || revisions.length === 0 ? (
            <p className="text-muted-foreground">暂无修订记录</p>
          ) : (
            revisions.map((r) => (
              <div key={r.id} className="flex items-start justify-between gap-2 py-1">
                <div className="min-w-0">
                  <div className="truncate">第{r.chapterNumber}章 · {r.changeNote}</div>
                  <div className="text-muted-foreground">{formatTime(r.createdAt)}</div>
                </div>
                <button
                  onClick={() => onRollback(r.id)}
                  className="shrink-0 rounded border border-border px-1.5 py-0.5 hover:bg-accent"
                >
                  回滚
                </button>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  )
}

function CardEditDialog({
  mode,
  card,
  onClose,
  onSave,
}: {
  mode: 'create' | 'edit'
  card?: StoryCard
  onClose: () => void
  onSave: (type: StoryCardType, name: string, aliases: string, content: string) => Promise<void>
}) {
  const [type, setType] = useState<StoryCardType>(card?.type || 'character')
  const [name, setName] = useState(card?.name || '')
  const [aliases, setAliases] = useState(card?.aliases || '')
  const [content, setContent] = useState(card?.content || cardTemplateJson('character'))
  const [error, setError] = useState('')

  const handleTypeChange = (t: StoryCardType) => {
    setType(t)
    if (mode === 'create') setContent(cardTemplateJson(t))
  }

  const handleSave = async (json: string) => {
    if (!name.trim()) {
      setError('请填写卡片名称')
      return
    }
    await onSave(type, name.trim(), aliases.trim(), json)
  }

  return (
    <Dialog open onClose={onClose} title={mode === 'create' ? '新建卡片' : `编辑 · ${card?.name}`} className="max-w-2xl">
      <div className="space-y-3">
        <div className="flex gap-3">
          <div className="w-32">
            <label className="mb-1 block text-xs text-muted-foreground">类型</label>
            <select
              value={type}
              onChange={(e) => handleTypeChange(e.target.value as StoryCardType)}
              className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
            >
              {ALL_TYPES.map((t) => (
                <option key={t} value={t}>{TYPE_LABELS[t]}</option>
              ))}
            </select>
          </div>
          <div className="flex-1">
            <label className="mb-1 block text-xs text-muted-foreground">名称</label>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="卡片名称" autoFocus />
          </div>
        </div>
        <div>
          <label className="mb-1 block text-xs text-muted-foreground">别名（逗号分隔，用于自动命中）</label>
          <Input
            value={aliases}
            onChange={(e) => setAliases(e.target.value)}
            placeholder="如：小李,李兄"
          />
        </div>
        <CardFormEditor
          type={type}
          initialContent={content}
          onCancel={onClose}
          onSave={async (json) => { setContent(json); setError(''); await handleSave(json) }}
        />
        {error && <p className="text-xs text-destructive">{error}</p>}
      </div>
    </Dialog>
  )
}
