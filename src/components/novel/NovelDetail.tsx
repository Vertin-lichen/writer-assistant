import { useState } from 'react'
import { ArrowLeft, Plus, Trash2, Edit2, Download, FileText, BookOpen, Brain, Lightbulb } from 'lucide-react'
import type { Novel, NovelChapter, NovelChapterMeta } from '@/types'
import { Button } from '../common/Button'
import { Input } from '../common/Input'
import { Dialog } from '../common/Dialog'
import { formatTime } from '@/lib/utils'
import { exportAsMarkdown, exportAsPlainText } from '@/lib/export'
import { StoryMemoryView } from './StoryMemoryView'
import { InspirationView } from './InspirationView'

interface Props {
  novel: Novel
  chapters: NovelChapterMeta[]
  workspaceId?: string
  backfillProgress?: { done: number; total: number; current: string; phase: string } | null
  onBack: () => void
  onAddChapter: (title: string) => void
  onDeleteChapter: (id: string) => void
  onEditChapter: (chapter: NovelChapterMeta) => void
  onUpdateTitle: (title: string) => void
  onReadMerged?: (ids: string[]) => void
  onReadAll?: () => void
  onBackfill?: (mode: 'new_only' | 'full') => void
  onStartWriting?: () => void
}

export function NovelDetail(props: Props) {
  const [showAdd, setShowAdd] = useState(false)
  const [newChapterTitle, setNewChapterTitle] = useState('')
  const [deleteTarget, setDeleteTarget] = useState<NovelChapterMeta | null>(null)
  const [showEditTitle, setShowEditTitle] = useState(false)
  const [editTitleValue, setEditTitleValue] = useState(props.novel.title)
  const [showExport, setShowExport] = useState(false)
  const [selectMode, setSelectMode] = useState(false)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [showMemory, setShowMemory] = useState(false)
  const [showInspiration, setShowInspiration] = useState(false)

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const handleExport = async (format: 'md' | 'txt') => {
    setShowExport(false)
    const fileName = `${props.novel.title}.${format}`
    const filePath = await window.api.dialog.saveFile(fileName)
    if (!filePath) return

    // 导出需要正文 → 通过 chapters:getAll 读取完整章节
    const fullChapters = await window.api.chapters.getAll(props.novel.id)
    const content = format === 'md'
      ? exportAsMarkdown(props.novel, fullChapters)
      : exportAsPlainText(props.novel, fullChapters)

    await window.api.file.write(filePath, content)
  }

  return (
    <div className="flex h-full flex-col">
      {/* 回填进度条 */}
      {props.backfillProgress && props.backfillProgress.total > 0 && (
        <div className="border-b border-blue-500/20 bg-blue-500/5 px-4 py-2">
          <div className="flex items-center gap-2 text-xs text-blue-600">
            <span className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-blue-500 border-t-transparent" />
            <span>正在回填记忆：{props.backfillProgress.current}（{props.backfillProgress.done}/{props.backfillProgress.total}）</span>
          </div>
          <div className="mt-1 h-1 overflow-hidden rounded-full bg-blue-500/10">
            <div
              className="h-full bg-blue-500 transition-all"
              style={{ width: `${props.backfillProgress.total ? (props.backfillProgress.done / props.backfillProgress.total * 100) : 0}%` }}
            />
          </div>
        </div>
      )}
      {/* 顶部 */}
      <div className="flex items-center justify-between border-b border-border px-4 py-3">
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="icon" onClick={props.onBack}>
            <ArrowLeft size={18} />
          </Button>
          <h1 className="text-base font-semibold">{props.novel.title}</h1>
          <button
            onClick={() => {
              setEditTitleValue(props.novel.title)
              setShowEditTitle(true)
            }}
            className="opacity-60 hover:opacity-100"
          >
            <Edit2 size={14} />
          </button>
        </div>
        <div className="flex items-center gap-1">
          {selectMode ? (
            <>
              <Button variant="outline" size="sm" disabled={selectedIds.size === 0}
                      onClick={() => props.onReadMerged?.([...selectedIds])}>
                合并预览（{selectedIds.size}）
              </Button>
              <Button variant="ghost" size="sm"
                      onClick={() => { setSelectMode(false); setSelectedIds(new Set()) }}>
                退出选择
              </Button>
            </>
          ) : (
            <>
              <Button variant="outline" size="sm" onClick={() => props.onReadAll?.()}>全书阅读</Button>
              <Button variant="outline" size="sm" onClick={() => setSelectMode(true)}>选择章节</Button>
              <Button variant="outline" size="sm" onClick={() => props.onBackfill?.('new_only')}>
                回填新剧情
              </Button>
              <Button variant="ghost" size="sm" onClick={() => props.onBackfill?.('full')}>
                从头回顾
              </Button>
              <Button variant="outline" size="sm" onClick={() => setShowMemory(true)}>
                <Brain size={14} className="mr-1" /> 故事记忆
              </Button>
              <Button variant="outline" size="sm" onClick={() => setShowInspiration(true)}>
                <Lightbulb size={14} className="mr-1" /> 灵感
              </Button>
              <Button variant="outline" size="sm" onClick={() => props.onStartWriting?.()}>进入创作</Button>
              <Button variant="outline" size="sm" onClick={() => setShowExport(true)}>
                <Download size={14} className="mr-1" /> 导出
              </Button>
              <Button variant="primary" size="sm" onClick={() => setShowAdd(true)}>
                <Plus size={14} className="mr-1" /> 添加章节
              </Button>
            </>
          )}
        </div>
      </div>

      {/* 章节列表 */}
      <div className="flex-1 overflow-y-auto p-4">
        {props.chapters.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center text-muted-foreground">
            <BookOpen size={48} className="mb-4 opacity-30" />
            <p className="text-sm">暂无章节</p>
            <p className="mt-1 text-xs">点击右上角添加章节</p>
          </div>
        ) : (
          <div className="mx-auto max-w-3xl space-y-2">
            {props.chapters.map((ch, index) => (
              <div
                key={ch.id}
                onClick={() => selectMode ? toggleSelect(ch.id) : props.onEditChapter(ch)}
                className="group flex cursor-pointer items-center gap-3 rounded-lg border border-border p-3.5 transition-colors hover:bg-accent/50"
              >
                {selectMode && (
                  <input
                    type="checkbox"
                    checked={selectedIds.has(ch.id)}
                    onChange={() => toggleSelect(ch.id)}
                    onClick={(e) => e.stopPropagation()}
                    className="shrink-0"
                  />
                )}
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-secondary text-xs font-medium text-secondary-foreground">
                  {ch.chapterNumber}
                </span>
                <div className="flex-1 min-w-0">
                  <div className="truncate text-sm font-medium">{ch.title}</div>
                  <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    <span className="shrink-0 tabular-nums">
                      {ch.charCount ? `${ch.charCount.toLocaleString()} 字` : '空白'}
                    </span>
                    {ch.summary && (
                      <>
                        <span className="opacity-40">·</span>
                        <span className="truncate" title={ch.summary}>{ch.summary}</span>
                      </>
                    )}
                  </div>
                </div>
                <span className="text-xs text-muted-foreground">{formatTime(ch.updatedAt)}</span>
                <button
                  onClick={(e) => {
                    e.stopPropagation()
                    setDeleteTarget(ch)
                  }}
                  className="opacity-0 group-hover:opacity-60 hover:opacity-100"
                >
                  <Trash2 size={14} className="text-destructive" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 添加章节对话框 */}
      <Dialog open={showAdd} onClose={() => setShowAdd(false)} title="添加章节">
        <div className="space-y-3">
          <Input
            value={newChapterTitle}
            onChange={(e) => setNewChapterTitle(e.target.value)}
            placeholder="章节标题"
            autoFocus
            onKeyDown={(e) => {
              if (e.key === 'Enter' && newChapterTitle.trim()) {
                props.onAddChapter(newChapterTitle.trim())
                setNewChapterTitle('')
                setShowAdd(false)
              }
            }}
          />
          <div className="flex justify-end gap-2">
            <Button variant="outline" size="sm" onClick={() => setShowAdd(false)}>取消</Button>
            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                if (newChapterTitle.trim()) {
                  props.onAddChapter(newChapterTitle.trim())
                  setNewChapterTitle('')
                  setShowAdd(false)
                }
              }}
            >
              添加
            </Button>
          </div>
        </div>
      </Dialog>

      {/* 删除章节确认 */}
      <Dialog open={!!deleteTarget} onClose={() => setDeleteTarget(null)} title="删除章节">
        <p className="text-sm">确定要删除「{deleteTarget?.title}」吗？</p>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="outline" size="sm" onClick={() => setDeleteTarget(null)}>取消</Button>
          <Button
            variant="destructive"
            size="sm"
            onClick={() => {
              if (deleteTarget) props.onDeleteChapter(deleteTarget.id)
              setDeleteTarget(null)
            }}
          >
            删除
          </Button>
        </div>
      </Dialog>

      {/* 编辑标题对话框 */}
      <Dialog open={showEditTitle} onClose={() => setShowEditTitle(false)} title="编辑小说标题">
        <div className="space-y-3">
          <Input
            value={editTitleValue}
            onChange={(e) => setEditTitleValue(e.target.value)}
            placeholder="标题"
            autoFocus
          />
          <div className="flex justify-end gap-2">
            <Button variant="outline" size="sm" onClick={() => setShowEditTitle(false)}>取消</Button>
            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                if (editTitleValue.trim()) {
                  props.onUpdateTitle(editTitleValue.trim())
                  setShowEditTitle(false)
                }
              }}
            >
              保存
            </Button>
          </div>
        </div>
      </Dialog>

      {/* 导出格式选择 */}
      <Dialog open={showExport} onClose={() => setShowExport(false)} title="导出小说">
        <p className="mb-4 text-sm">选择导出格式：</p>
        <div className="flex justify-center gap-3">
          <Button variant="outline" onClick={() => handleExport('md')}>
            <FileText size={16} className="mr-1" /> Markdown (.md)
          </Button>
          <Button variant="outline" onClick={() => handleExport('txt')}>
            <FileText size={16} className="mr-1" /> 纯文本 (.txt)
          </Button>
        </div>
      </Dialog>

      {/* 故事记忆面板 */}
      {showMemory && props.workspaceId && (
        <div className="fixed inset-0 z-50 bg-background">
          <StoryMemoryView
            novel={props.novel}
            chapters={props.chapters}
            workspaceId={props.workspaceId}
            onClose={() => setShowMemory(false)}
          />
        </div>
      )}

      {/* 灵感笔记面板 */}
      {showInspiration && props.workspaceId && (
        <div className="fixed inset-0 z-50 bg-background">
          <InspirationView
            novel={props.novel}
            workspaceId={props.workspaceId}
            onClose={() => setShowInspiration(false)}
          />
        </div>
      )}
    </div>
  )
}
