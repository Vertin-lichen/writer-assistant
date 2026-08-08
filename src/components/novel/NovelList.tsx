import { useState } from 'react'
import { BookOpen, Plus, Trash2, Download, Edit2, ChevronRight, FileText } from 'lucide-react'
import type { Novel } from '@/types'
import { Button } from '../common/Button'
import { Input } from '../common/Input'
import { Dialog } from '../common/Dialog'
import { formatTime } from '@/lib/utils'

interface Props {
  novels: Novel[]
  onSelect: (novel: Novel) => void
  onCreate: (title: string) => Promise<Novel>
  onDelete: (id: string) => void
  onImport?: () => void
}

export function NovelList({ novels, onSelect, onCreate, onDelete, onImport }: Props) {
  const [showCreate, setShowCreate] = useState(false)
  const [newTitle, setNewTitle] = useState('')
  const [deleteTarget, setDeleteTarget] = useState<Novel | null>(null)

  const handleCreate = async () => {
    if (!newTitle.trim()) return
    await onCreate(newTitle.trim())
    setNewTitle('')
    setShowCreate(false)
  }

  return (
    <div className="flex h-full flex-col">
      {/* 顶部 */}
      <div className="flex items-center justify-between border-b border-border px-4 py-3">
        <div className="flex items-center gap-2">
          <BookOpen size={18} />
          <h1 className="text-base font-semibold">我的小说</h1>
        </div>
        <Button variant="outline" size="sm" onClick={onImport}>
          <Download size={14} className="mr-1" /> 导入小说
        </Button>
        <Button variant="primary" size="sm" onClick={() => setShowCreate(true)}>
          <Plus size={14} className="mr-1" /> 新建小说
        </Button>
      </div>

      {/* 列表 */}
      <div className="flex-1 overflow-y-auto p-4">
        {novels.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center text-muted-foreground">
            <BookOpen size={48} className="mb-4 opacity-30" />
            <p className="text-sm">暂无小说</p>
            <p className="mt-1 text-xs">点击右上角新建小说</p>
          </div>
        ) : (
          <div className="mx-auto grid max-w-3xl gap-3">
            {novels.map((novel) => (
              <div
                key={novel.id}
                onClick={() => onSelect(novel)}
                className="group flex cursor-pointer items-center gap-3 rounded-lg border border-border p-4 transition-colors hover:bg-accent/50"
              >
                <FileText size={20} className="shrink-0 opacity-40" />
                <div className="flex-1 min-w-0">
                  <div className="truncate font-medium">{novel.title}</div>
                  <div className="text-xs text-muted-foreground">{formatTime(novel.updatedAt)}</div>
                </div>
                <button
                  onClick={(e) => {
                    e.stopPropagation()
                    setDeleteTarget(novel)
                  }}
                  className="opacity-0 group-hover:opacity-60 hover:opacity-100"
                >
                  <Trash2 size={16} className="text-destructive" />
                </button>
                <ChevronRight size={16} className="opacity-30" />
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 新建对话框 */}
      <Dialog open={showCreate} onClose={() => setShowCreate(false)} title="新建小说">
        <div className="space-y-3">
          <Input
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            placeholder="小说标题"
            autoFocus
            onKeyDown={(e) => e.key === 'Enter' && handleCreate()}
          />
          <div className="flex justify-end gap-2">
            <Button variant="outline" size="sm" onClick={() => setShowCreate(false)}>取消</Button>
            <Button variant="primary" size="sm" onClick={handleCreate} disabled={!newTitle.trim()}>
              创建
            </Button>
          </div>
        </div>
      </Dialog>

      {/* 删除确认 */}
      <Dialog open={!!deleteTarget} onClose={() => setDeleteTarget(null)} title="删除小说">
        <p className="text-sm">确定要删除「{deleteTarget?.title}」吗？此操作不可撤销。</p>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="outline" size="sm" onClick={() => setDeleteTarget(null)}>取消</Button>
          <Button
            variant="destructive"
            size="sm"
            onClick={() => {
              if (deleteTarget) onDelete(deleteTarget.id)
              setDeleteTarget(null)
            }}
          >
            删除
          </Button>
        </div>
      </Dialog>
    </div>
  )
}
