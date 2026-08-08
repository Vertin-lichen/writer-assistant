import { useState, useEffect, useCallback, useRef } from 'react'
import { Plus, Trash2, Pin, X, Eye, Edit3 } from 'lucide-react'
import type { Novel, InspirationNoteMeta } from '@/types'
import { Button } from '../common/Button'
import { Input } from '../common/Input'
import { Dialog } from '../common/Dialog'
import { formatTime } from '@/lib/utils'

interface Props {
  novel: Novel
  workspaceId: string
  onClose: () => void
}

/** 灵感笔记：手动记录剧情想法，AI 默认不读取（勾选/关键词才注入）；自由访问模式开启时自动注入全部 */
export function InspirationView({ novel, workspaceId, onClose }: Props) {
  const [notes, setNotes] = useState<InspirationNoteMeta[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [content, setContent] = useState('')
  const [title, setTitle] = useState('')
  const [tags, setTags] = useState('')
  const [preview, setPreview] = useState(false)
  const [showDelete, setShowDelete] = useState(false)
  const [creating, setCreating] = useState(false)
  const [newTitle, setNewTitle] = useState('')
  const [inspirationFreeAccess, setInspirationFreeAccess] = useState(false)
  const saveTimer = useRef<number | null>(null)

  const load = useCallback(async () => {
    const list = await window.api.inspirations.list(novel.id)
    setNotes(list as InspirationNoteMeta[])
    return list as InspirationNoteMeta[]
  }, [novel.id])

  useEffect(() => { load() }, [load])

  // 读取灵感自由访问设置（用于顶部提示文案）
  useEffect(() => {
    window.api.settings.get().then((s) => setInspirationFreeAccess(!!s.inspirationFreeAccess)).catch(() => {})
  }, [])

  const selectNote = useCallback(async (n: InspirationNoteMeta) => {
    const full = await window.api.inspirations.get(n.id)
    if (!full) return
    setSelectedId(n.id)
    setTitle(full.title)
    setContent(full.content)
    setTags(full.tags || '')
  }, [])

  // 自动保存（1 秒防抖）
  const scheduleSave = useCallback((id: string) => {
    if (saveTimer.current) window.clearTimeout(saveTimer.current)
    saveTimer.current = window.setTimeout(async () => {
      await window.api.inspirations.update(id, { title, content, tags })
    }, 1000)
  }, [title, content, tags])

  useEffect(() => {
    if (!selectedId) return
    scheduleSave(selectedId)
  }, [title, content, tags, selectedId, scheduleSave])

  useEffect(() => () => {
    if (saveTimer.current) window.clearTimeout(saveTimer.current)
  }, [])

  const handleCreate = async () => {
    if (!newTitle.trim()) return
    const note = await window.api.inspirations.create({
      novelId: novel.id,
      workspaceId,
      title: newTitle.trim(),
      content: '',
    })
    setNewTitle('')
    setCreating(false)
    await selectNote(note as InspirationNoteMeta)
    await load()
  }

  const handleDelete = async () => {
    if (!selectedId) return
    await window.api.inspirations.delete(selectedId)
    setSelectedId(null)
    setContent('')
    setTitle('')
    setTags('')
    setShowDelete(false)
    await load()
  }

  const togglePin = async (n: InspirationNoteMeta) => {
    await window.api.inspirations.update(n.id, { pinned: !n.pinned })
    await load()
    if (selectedId === n.id) setNotes((prev) => prev.map((x) => x.id === n.id ? { ...x, pinned: !n.pinned } : x))
  }

  return (
    <div className="flex h-full flex-col">
      {/* 顶部 */}
      <div className="flex items-center justify-between border-b border-border px-4 py-3">
        <h2 className="text-base font-semibold">灵感笔记 · {novel.title}</h2>
        <div className="flex items-center gap-2">
          <span className="text-[11px] text-muted-foreground">
            {inspirationFreeAccess
              ? '自由访问已开启：创作 AI 自动读取全部灵感，且可改写'
              : '灵感默认不注入 AI 上下文，在创作区勾选或聊起时才会被读取'}
          </span>
          <Button variant="ghost" size="sm" onClick={onClose}>关闭</Button>
        </div>
      </div>

      <div className="flex flex-1 overflow-hidden">
        {/* 左列：列表 */}
        <div className="flex w-64 shrink-0 flex-col border-r border-border p-3">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-xs text-muted-foreground">灵感列表（{notes.length}）</span>
            <Button variant="outline" size="sm" onClick={() => setCreating(true)}>
              <Plus size={12} className="mr-1" /> 新建
            </Button>
          </div>
          <div className="flex-1 space-y-1 overflow-y-auto">
            {notes.length === 0 && (
              <p className="px-2 py-4 text-center text-xs text-muted-foreground">
                暂无灵感<br />点击「新建」开始记录
              </p>
            )}
            {notes.map((n) => (
              <div
                key={n.id}
                onClick={() => selectNote(n)}
                className={`group cursor-pointer rounded-md border p-2 ${
                  selectedId === n.id ? 'border-primary bg-primary/5' : 'border-border hover:bg-accent/50'
                }`}
              >
                <div className="flex items-center gap-1">
                  {n.pinned && <Pin size={10} className="shrink-0 text-primary" />}
                  <span className="flex-1 truncate text-xs font-medium">{n.title}</span>
                  <button
                    onClick={(e) => { e.stopPropagation(); togglePin(n) }}
                    className="opacity-0 group-hover:opacity-60 hover:opacity-100"
                    title={n.pinned ? '取消置顶' : '置顶'}
                  >
                    <Pin size={10} className={n.pinned ? 'text-primary' : ''} />
                  </button>
                </div>
                {n.tags && <div className="mt-0.5 truncate text-[10px] text-muted-foreground">#{n.tags}</div>}
                <div className="mt-0.5 text-[10px] text-muted-foreground/60">{formatTime(n.updatedAt)}</div>
              </div>
            ))}
          </div>
        </div>

        {/* 右列：编辑器 */}
        <div className="flex flex-1 flex-col">
          {selectedId ? (
            <>
              <div className="flex items-center gap-2 border-b border-border px-4 py-2">
                <Input
                  className="flex-1 font-medium"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="灵感标题，如「男主黑化伏笔」"
                />
                <Input
                  className="w-44"
                  value={tags}
                  onChange={(e) => setTags(e.target.value)}
                  placeholder="标签，逗号分隔"
                />
                <Button variant="ghost" size="sm" onClick={() => setPreview(!preview)}>
                  {preview ? <Edit3 size={13} className="mr-1" /> : <Eye size={13} className="mr-1" />}
                  {preview ? '编辑' : '预览'}
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setShowDelete(true)}>
                  <Trash2 size={13} className="text-destructive" />
                </Button>
              </div>
              <div className="flex-1 overflow-y-auto p-4">
                {preview ? (
                  <div className="mx-auto max-w-2xl whitespace-pre-wrap text-sm leading-relaxed">
                    {content || '（空）'}
                  </div>
                ) : (
                  <textarea
                    value={content}
                    onChange={(e) => setContent(e.target.value)}
                    placeholder="记录你的灵感：剧情走向、伏笔、人物设定、名场面…… 写正文时 AI 默认不会读到这些内容。"
                    className="h-full w-full resize-none rounded-md border border-border bg-background px-3 py-2 text-sm leading-relaxed"
                  />
                )}
              </div>
            </>
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center text-muted-foreground">
              <X size={32} className="mb-2 opacity-20" />
              <p className="text-sm">选择左侧灵感开始查看/编辑</p>
            </div>
          )}
        </div>
      </div>

      {/* 新建对话框 */}
      <Dialog open={creating} onClose={() => setCreating(false)} title="新建灵感">
        <div className="space-y-3">
          <Input
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            placeholder="灵感标题，如「第三章反转设想」"
            autoFocus
            onKeyDown={(e) => {
              if (e.key === 'Enter' && newTitle.trim()) handleCreate()
            }}
          />
          <div className="flex justify-end gap-2">
            <Button variant="outline" size="sm" onClick={() => setCreating(false)}>取消</Button>
            <Button variant="primary" size="sm" onClick={handleCreate} disabled={!newTitle.trim()}>创建</Button>
          </div>
        </div>
      </Dialog>

      {/* 删除确认 */}
      <Dialog open={showDelete} onClose={() => setShowDelete(false)} title="删除灵感">
        <p className="text-sm">确定删除灵感「{title}」吗？此操作不可恢复。</p>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="outline" size="sm" onClick={() => setShowDelete(false)}>取消</Button>
          <Button variant="destructive" size="sm" onClick={handleDelete}>删除</Button>
        </div>
      </Dialog>
    </div>
  )
}
