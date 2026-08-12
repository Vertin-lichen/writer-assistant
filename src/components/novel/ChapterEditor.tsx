import { useState, useEffect, useRef } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { ArrowLeft, Edit2, Eye, FileText } from 'lucide-react'
import type { NovelChapter, NovelChapterMeta } from '@/types'
import { Button } from '../common/Button'
import { Input } from '../common/Input'

interface Props {
  chapter: NovelChapterMeta
  onBack: () => void
  onUpdate: (id: string, updates: Partial<NovelChapter>) => void
}

const MARKDOWN_TOOLS = [
  { label: 'H1', insert: '# ' },
  { label: 'H2', insert: '## ' },
  { label: 'H3', insert: '### ' },
  { label: 'B', insert: '****' },
  { label: 'I', insert: '**' },
  { label: '~~', insert: '~~~~' },
  { label: '•', insert: '- ' },
  { label: '1.', insert: '1. ' },
  { label: '—', insert: '---\n' },
  { label: '>', insert: '> ' },
  { label: '`', insert: '``' },
  { label: '```', insert: '```\n\n```' },
  { label: '[]', insert: '[链接文字](url)' },
]

export function ChapterEditor({ chapter, onBack, onUpdate }: Props) {
  const [mode, setMode] = useState<'preview' | 'edit'>('preview')
  const [title, setTitle] = useState(chapter.title)
  const [content, setContent] = useState('')
  const [summary, setSummary] = useState(chapter.summary || '')
  const [showSummaryPanel, setShowSummaryPanel] = useState(false)
  const [loading, setLoading] = useState(true)
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // 打开章节时通过 chapters:get 读取正文文件
  useEffect(() => {
    let cancelled = false
    setTitle(chapter.title)
    setSummary(chapter.summary || '')
    setContent('')
    setLoading(true)
    window.api.chapters.get(chapter.id).then((full) => {
      if (!cancelled) {
        setContent(full?.content ?? '')
        setLoading(false)
      }
    })
    return () => { cancelled = true }
  }, [chapter.id, chapter.title, chapter.summary])

  // 实时字数（编辑时随内容变化，预览时用 store 的 charCount）
  const liveCharCount = content.length || chapter.charCount || 0

  // 自动保存（防抖 1 秒）
  useEffect(() => {
    if (loading) return
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
    if (title !== chapter.title || content !== '') {
      saveTimerRef.current = setTimeout(() => {
        onUpdate(chapter.id, { title, content })
      }, 1000)
    }
    return () => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [title, content, loading])

  const handleBack = () => {
    // 退出前立即保存
    if (title !== chapter.title || content !== '') {
      onUpdate(chapter.id, { title, content })
    }
    if (summary !== (chapter.summary || '')) {
      onUpdate(chapter.id, { summary })
    }
    onBack()
  }

  const saveSummary = () => {
    onUpdate(chapter.id, { summary })
  }

  const insertText = (text: string) => {
    setContent((prev) => prev + text)
  }

  return (
    <div className="flex h-full flex-col">
      {/* 顶部 */}
      <div className="flex items-center justify-between border-b border-border px-4 py-3">
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="icon" onClick={handleBack}>
            <ArrowLeft size={18} />
          </Button>
          <span className="text-sm font-medium">{title || '章节'}</span>
          <span className="text-xs text-muted-foreground tabular-nums">
            {liveCharCount.toLocaleString()} 字
          </span>
        </div>
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setShowSummaryPanel(!showSummaryPanel)}
          >
            <FileText size={14} className="mr-1" />
            {showSummaryPanel ? '隐藏摘要' : '摘要'}
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setMode(mode === 'preview' ? 'edit' : 'preview')}
          >
            {mode === 'preview' ? (
              <>
                <Edit2 size={14} className="mr-1" /> 编辑
              </>
            ) : (
              <>
                <Eye size={14} className="mr-1" /> 预览
              </>
            )}
          </Button>
        </div>
      </div>

      {/* 标题输入 */}
      <div className="border-b border-border px-4 py-2">
        <Input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="章节标题"
          className="border-none bg-transparent text-base font-medium focus-visible:ring-0"
        />
      </div>

      {/* 内容区 + 摘要侧栏 */}
      <div className="flex flex-1 overflow-hidden">
        {/* 主内容区 */}
        {mode === 'preview' ? (
          <div className="flex-1 overflow-y-auto px-6 py-4">
            {content.trim() === '' ? (
              <p className="text-sm text-muted-foreground">空白章节，点击编辑按钮添加内容</p>
            ) : (
              <div className="markdown-body mx-auto max-w-3xl">
                <ReactMarkdown remarkPlugins={[remarkGfm]}>{content}</ReactMarkdown>
              </div>
            )}
          </div>
        ) : (
          <div className="flex flex-1 flex-col overflow-hidden">
            {/* Markdown 工具栏 */}
            <div className="flex gap-1.5 overflow-x-auto border-b border-border px-3 py-2">
              {MARKDOWN_TOOLS.map((tool) => (
                <button
                  key={tool.label}
                  onClick={() => insertText(tool.insert)}
                  className="shrink-0 rounded border border-border bg-secondary px-2 py-1 text-xs text-secondary-foreground hover:bg-accent transition-colors"
                >
                  {tool.label}
                </button>
              ))}
            </div>

            {/* 编辑区 */}
            <textarea
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder="输入章节内容（支持 Markdown 语法）..."
              className="flex-1 resize-none bg-background px-6 py-4 text-sm outline-none"
            />
          </div>
        )}

        {/* 摘要侧栏 */}
        {showSummaryPanel && (
          <div className="w-72 shrink-0 overflow-y-auto border-l border-border p-4">
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-xs font-semibold text-muted-foreground">章节摘要</h3>
              <Button variant="ghost" size="sm" onClick={saveSummary}>
                保存
              </Button>
            </div>
            <textarea
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              placeholder="输入章节摘要（用于回填与上下文注入）..."
              className="h-48 w-full resize-none rounded-md border border-border bg-background px-2 py-1.5 text-xs"
            />
            <div className="mt-2 text-[10px] text-muted-foreground">
              字数：{liveCharCount.toLocaleString()} 字
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
