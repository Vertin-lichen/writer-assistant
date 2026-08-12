import { useState, useMemo, useCallback, useRef } from 'react'
import { ArrowLeft, Upload, FileText, Plus, Trash2, ArrowUp, ArrowDown, Download, Loader2, Scissors } from 'lucide-react'
import type { SplitChapterPreview } from '@/lib/markdownSplitter'
import { splitMarkdown, mergeChapters, splitChapterAt, moveChapter, removeChapter, renameChapter } from '@/lib/markdownSplitter'
import { Button } from '../common/Button'
import { Input } from '../common/Input'

interface Props {
  workspaceId: string | undefined
  onBack: () => void
  onImported: (novelId: string) => void
}

type Step = 'pick' | 'preview' | 'backfill' | 'done'

interface FileResult {
  fileName: string
  text?: string
  error?: string
}

export function ImportWizard({ workspaceId, onBack, onImported }: Props) {
  const [step, setStep] = useState<Step>('pick')
  const [files, setFiles] = useState<FileResult[]>([])
  const [novelTitle, setNovelTitle] = useState('')
  const [chapters, setChapters] = useState<SplitChapterPreview[]>([])
  const [importing, setImporting] = useState(false)
  const [backfillEnabled, setBackfillEnabled] = useState(true)
  const [autoAcceptSummaries, setAutoAcceptSummaries] = useState(false)
  const [backfillProgress, setBackfillProgress] = useState({ done: 0, total: 0, current: '' })
  const [backfillRunning, setBackfillRunning] = useState(false)
  const [committedNovelId, setCommittedNovelId] = useState<string | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const [error, setError] = useState('')

  const handlePick = useCallback(async () => {
    const result = await window.api.importer.pickAndParse()
    if (!result || result.length === 0) return
    setFiles(result)
    const valid = result.filter((f) => f.text)
    if (valid.length === 0) { setError('所选文件均无法解析'); return }
    setError('')
    if (valid.length === 1) {
      const parts = splitMarkdown(valid[0].text!)
      setChapters(parts)
      const title = valid[0].fileName.replace(/\.(md|txt|docx|doc)$/i, '')
      setNovelTitle(title)
    } else {
      setChapters(valid.map((f) => ({
        title: f.fileName.replace(/\.(md|txt|docx|doc)$/i, ''),
        content: f.text!,
        charCount: f.text!.length,
      })))
    }
    setStep('preview')
  }, [])

  const handleCommit = useCallback(async () => {
    if (!workspaceId || !novelTitle.trim()) return
    setImporting(true)
    try {
      const novel = await window.api.novels.create(novelTitle.trim(), workspaceId)
      for (const ch of chapters) {
        await window.api.chapters.add(novel.id, ch.title, ch.content)
      }
      if (backfillEnabled) {
        setStep('backfill')
        setBackfillRunning(true)
        abortRef.current = new AbortController()
        try {
          const { backfillNovelMemory } = await import('@/lib/importBackfill')
          const ws = await window.api.workspaces.list()
          const currentWs = ws.find((w) => w.id === workspaceId)
          const settings = await window.api.settings.get()
          if (currentWs) {
            await backfillNovelMemory(settings, currentWs, novel.id, (p) => {
              setBackfillProgress({ done: p.done, total: p.total, current: p.current })
            }, abortRef.current.signal, { autoAcceptSummaries })
          }
        } catch (e) {
          if ((e as Error).name !== 'AbortError') {
            console.error('回填出错:', e)
          }
        }
        setBackfillRunning(false)
      }
      setCommittedNovelId(novel.id)
      setStep('done')
      onImported(novel.id)
    } catch (e) {
      setError((e as Error).message)
    }
    setImporting(false)
  }, [workspaceId, novelTitle, chapters, backfillEnabled, onImported])

  const handleCancelBackfill = () => {
    abortRef.current?.abort()
    setBackfillRunning(false)
  }

  const estimatedCalls = backfillEnabled ? chapters.length : 0
  const estimatedTokens = chapters.reduce((s, c) => s + Math.min(c.charCount, 20000), 0) / 1.5

  if (step === 'pick') {
    return (
      <div className="flex h-full flex-col">
        <div className="flex items-center gap-2 border-b border-border px-4 py-3">
          <Button variant="ghost" size="icon" onClick={onBack}><ArrowLeft size={18} /></Button>
          <h1 className="text-base font-semibold">导入小说</h1>
        </div>
        <div className="flex flex-1 flex-col items-center justify-center gap-4 p-8">
          <Upload size={48} className="opacity-30" />
          <p className="text-sm text-muted-foreground">支持 md/txt/docx/doc 格式，单文件自动拆分，多文件每文件=一章</p>
          <Button variant="primary" onClick={handlePick}>
            <FileText size={16} className="mr-1" /> 选择文件
          </Button>
          {error && <p className="text-xs text-destructive">{error}</p>}
        </div>
      </div>
    )
  }

  if (step === 'preview') {
    return (
      <div className="flex h-full flex-col">
        <div className="flex items-center gap-2 border-b border-border px-4 py-3">
          <Button variant="ghost" size="icon" onClick={() => setStep('pick')}><ArrowLeft size={18} /></Button>
          <h1 className="text-base font-semibold">预览拆分</h1>
          <div className="flex-1" />
          <div className="text-xs text-muted-foreground">
            预计 {estimatedCalls} 次快速档调用，约 {Math.round(estimatedTokens)} 输入 token
          </div>
        </div>
        <div className="flex-1 overflow-y-auto p-4">
          <div className="mx-auto max-w-3xl space-y-4">
            <div className="flex items-center gap-2">
              <label className="text-xs text-muted-foreground">小说标题</label>
              <Input value={novelTitle} onChange={(e) => setNovelTitle(e.target.value)}
                     placeholder="输入小说标题" className="w-64" />
            </div>
            <div className="space-y-2">
              {chapters.map((ch, i) => (
                <ChapterRow key={i} index={i} chapter={ch} total={chapters.length}
                  onMerge={() => setChapters((prev) => mergeChapters(prev, i))}
                  onSplit={(offset) => setChapters((prev) => splitChapterAt(prev, i, offset))}
                  onMoveUp={() => setChapters((prev) => moveChapter(prev, i, -1))}
                  onMoveDown={() => setChapters((prev) => moveChapter(prev, i, 1))}
                  onRemove={() => setChapters((prev) => removeChapter(prev, i))}
                  onRename={(title) => setChapters((prev) => renameChapter(prev, i, title))}
                />
              ))}
            </div>
            {error && <p className="text-xs text-destructive">{error}</p>}
          </div>
        </div>
        <div className="flex items-center justify-between border-t border-border px-4 py-3">
          <div className="space-y-1">
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              <input type="checkbox" checked={backfillEnabled}
                     onChange={(e) => setBackfillEnabled(e.target.checked)} />
              导入后立即生成章节摘要
            </label>
            {backfillEnabled && (
              <label className="flex items-center gap-2 pl-5 text-xs text-muted-foreground">
                <input type="checkbox" checked={autoAcceptSummaries}
                       onChange={(e) => setAutoAcceptSummaries(e.target.checked)} />
                自动接受摘要（跳过待确认队列）
              </label>
            )}
          </div>
          <Button variant="primary" onClick={handleCommit} disabled={importing || !novelTitle.trim() || chapters.length === 0}>
            {importing ? <><Loader2 size={14} className="mr-1 animate-spin" /> 导入中...</> : '开始导入'}
          </Button>
        </div>
      </div>
    )
  }

  if (step === 'backfill') {
    return (
      <div className="flex h-full flex-col">
        <div className="border-b border-border px-4 py-3">
          <h1 className="text-base font-semibold">生成摘要与卡片</h1>
        </div>
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8">
          {backfillRunning ? (
            <>
              <Loader2 size={32} className="animate-spin opacity-50" />
              <p className="text-sm text-muted-foreground">正在处理：{backfillProgress.current}</p>
              <p className="text-xs text-muted-foreground">
                {backfillProgress.done} / {backfillProgress.total}
              </p>
              <Button variant="outline" size="sm" onClick={handleCancelBackfill}>暂停</Button>
            </>
          ) : (
            <>
              <Download size={32} className="opacity-30" />
              <p className="text-sm">摘要已进入待确认队列，请到章节页确认</p>
              <Button variant="primary" size="sm" onClick={() => { setStep('done'); onImported(committedNovelId || '') }}>
                继续
              </Button>
            </>
          )}
        </div>
      </div>
    )
  }

  return null
}

function ChapterRow({ index, chapter, total, onMerge, onSplit, onMoveUp, onMoveDown, onRemove, onRename, }: {
  index: number; chapter: SplitChapterPreview; total: number
  onMerge: () => void; onSplit: (offset: number) => void
  onMoveUp: () => void; onMoveDown: () => void
  onRemove: () => void; onRename: (title: string) => void
}) {
  const [editingTitle, setEditingTitle] = useState(false)
  const [titleDraft, setTitleDraft] = useState(chapter.title)
  const [splitMode, setSplitMode] = useState(false)
  const contentRef = useRef<HTMLTextAreaElement>(null)

  const handleSplitHere = () => {
    const pos = contentRef.current?.selectionStart ?? 0
    if (pos > 0 && pos < chapter.content.length) {
      onSplit(pos)
      setSplitMode(false)
    }
  }

  return (
    <div className="rounded-lg border border-border p-3">
      <div className="flex items-center gap-2">
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-secondary text-xs font-medium">
          {index + 1}
        </span>
        {editingTitle ? (
          <Input value={titleDraft} onChange={(e) => setTitleDraft(e.target.value)}
            onBlur={() => { onRename(titleDraft); setEditingTitle(false) }}
            onKeyDown={(e) => { if (e.key === 'Enter') { onRename(titleDraft); setEditingTitle(false) } }}
            className="w-48" autoFocus />
        ) : (
          <span className="flex-1 truncate text-sm font-medium cursor-pointer"
                onClick={() => { setTitleDraft(chapter.title); setEditingTitle(true) }}>
            {chapter.title}
          </span>
        )}
        <span className="text-xs text-muted-foreground">{chapter.charCount} 字</span>
        <div className="flex items-center gap-0.5">
          {index > 0 && <button onClick={onMoveUp} className="p-0.5 opacity-40 hover:opacity-100"><ArrowUp size={13} /></button>}
          {index < total - 1 && <button onClick={onMoveDown} className="p-0.5 opacity-40 hover:opacity-100"><ArrowDown size={13} /></button>}
          {index < total - 1 && <button onClick={onMerge} className="p-0.5 opacity-40 hover:opacity-100" title="合并到下一章"><Plus size={13} /></button>}
          <button onClick={() => setSplitMode((v) => !v)} className={`p-0.5 ${splitMode ? 'opacity-100 text-primary' : 'opacity-40 hover:opacity-100'}`} title="在此章内拆分">
            <Scissors size={13} />
          </button>
          <button onClick={onRemove} className="p-0.5 opacity-40 hover:opacity-100"><Trash2 size={13} className="text-destructive" /></button>
        </div>
      </div>

      {/* 再拆分：展开正文，光标定位后拆分 */}
      {splitMode && (
        <div className="mt-2 space-y-1.5 border-t border-border pt-2">
          <textarea
            ref={contentRef}
            readOnly
            value={chapter.content}
            className="h-32 w-full resize-none rounded-md border border-border bg-secondary/20 px-2 py-1.5 text-xs"
          />
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground">在正文中点击定位光标，然后：</span>
            <Button variant="outline" size="sm" onClick={handleSplitHere}>
              <Scissors size={12} className="mr-1" /> 在光标处拆分
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}
