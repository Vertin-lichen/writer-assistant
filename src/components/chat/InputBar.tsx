import { useState, useRef, useEffect } from 'react'
import { Send, Square, Paperclip, FileText, X, Globe } from 'lucide-react'
import { Button } from '../common/Button'
import { formatFileSize } from '@/lib/utils'
import type { UploadedDocument } from '@/types'

interface Props {
  onSend: (text: string) => void
  onStop: () => void
  onUpload: () => void
  documents: UploadedDocument[]
  onDeleteDoc: (id: string) => void
  streaming: boolean
  disabled: boolean
  /** 受控输入（可选：供外部 TokenBar 统计输入 token） */
  value?: string
  onChange?: (v: string) => void
  /** 联网检索快关：是否启用 */
  searchOn?: boolean
  /** 联网检索快关：切换回调 */
  onToggleSearch?: () => void
  /** 联网检索是否可用（全局开关开 + 已配 Key） */
  searchAvailable?: boolean
}

export function InputBar({ onSend, onStop, onUpload, documents, onDeleteDoc, streaming, disabled, value, onChange, searchOn, onToggleSearch, searchAvailable }: Props) {
  const [text, setText] = useState('')
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  // 受控优先：外部传 value 时用外部状态（TokenBar 需要感知输入）
  const currentText = value !== undefined ? value : text
  const handleTextChange = (v: string) => {
    if (value !== undefined) onChange?.(v)
    else setText(v)
  }

  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto'
      textareaRef.current.style.height = Math.min(textareaRef.current.scrollHeight, 200) + 'px'
    }
  }, [currentText])

  const handleSend = () => {
    if (!currentText.trim() || streaming || disabled) return
    onSend(currentText.trim())
    handleTextChange('')
  }

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      handleSend()
    }
  }

  return (
    <div className="border-t border-border bg-background p-3">
      {/* 已上传文件列表 */}
      {documents.length > 0 && (
        <div className="mb-2 flex flex-wrap gap-2">
          {documents.map((doc) => (
            <div
              key={doc.id}
              className="flex items-center gap-1.5 rounded-md border border-border bg-secondary px-2 py-1 text-xs"
            >
              <FileText size={12} className="opacity-60" />
              <span className="max-w-[150px] truncate">{doc.fileName}</span>
              <span className="text-muted-foreground">{formatFileSize(doc.fileSize)}</span>
              <button onClick={() => onDeleteDoc(doc.id)} className="opacity-60 hover:opacity-100">
                <X size={12} />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* 输入区 */}
      <div className="flex items-end gap-2">
        <Button variant="outline" size="icon" onClick={onUpload} disabled={disabled || streaming} title="上传文件">
          <Paperclip size={18} />
        </Button>

        {onToggleSearch && (
          <Button
            variant={searchOn ? 'primary' : 'outline'}
            size="icon"
            onClick={onToggleSearch}
            disabled={disabled || streaming || !searchAvailable}
            title={
              !searchAvailable
                ? '请先在设置中启用联网检索并配置百度搜索 API Key'
                : searchOn
                  ? '联网检索已开启（点击关闭）'
                  : '联网检索已关闭（点击开启）'
            }
          >
            <Globe size={18} />
          </Button>
        )}

        <textarea
          ref={textareaRef}
          value={currentText}
          onChange={(e) => handleTextChange(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={disabled ? '请先在设置中配置 API Key' : '输入消息，Enter 发送，Shift+Enter 换行'}
          disabled={disabled}
          rows={1}
          className="flex-1 resize-none rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
          style={{ maxHeight: '200px' }}
        />

        {streaming ? (
          <Button variant="destructive" size="icon" onClick={onStop} title="停止生成">
            <Square size={16} />
          </Button>
        ) : (
          <Button
            variant="primary"
            size="icon"
            onClick={handleSend}
            disabled={!currentText.trim() || disabled}
            title="发送"
          >
            <Send size={16} />
          </Button>
        )}
      </div>
    </div>
  )
}
