import { useMemo } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { ArrowLeft } from 'lucide-react'
import type { NovelChapter } from '@/types'
import { Button } from '../common/Button'

interface Props {
  title: string
  chapters: NovelChapter[]
  onBack: () => void
}

export function ReadingView({ title, chapters, onBack }: Props) {
  const merged = useMemo(
    () => chapters.map((ch) => `## ${ch.title}\n\n${ch.content}`).join('\n\n---\n\n'),
    [chapters],
  )
  const totalChars = chapters.reduce((sum, ch) => sum + (ch.charCount || ch.content.length || 0), 0)

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 border-b border-border px-4 py-3">
        <Button variant="ghost" size="icon" onClick={onBack}>
          <ArrowLeft size={18} />
        </Button>
        <span className="text-sm font-medium">
          {title} · 共 {chapters.length} 章 · {totalChars.toLocaleString()} 字
        </span>
      </div>
      <div className="flex-1 overflow-y-auto px-6 py-6">
        <div className="markdown-body mx-auto max-w-3xl">
          <ReactMarkdown remarkPlugins={[remarkGfm]}>{merged}</ReactMarkdown>
        </div>
      </div>
    </div>
  )
}
