import { useState } from 'react'
import { ArrowLeft, MessageSquare, Check, ChevronRight } from 'lucide-react'
import type { Conversation, ImportableMessage } from '@/types'
import { Button } from '../common/Button'
import { formatTime } from '@/lib/utils'

interface Props {
  conversations: Conversation[]
  selectedConvId: string | null
  importMessages: ImportableMessage[]
  importStep: 'selectConv' | 'selectMsgs' | 'importing'
  onSelectConversation: (convId: string) => void
  onToggleMessage: (msgId: string) => void
  onSelectAll: () => void
  onDeselectAll: () => void
  onConfirm: () => void
  onCancel: () => void
}

export function ImportFromChat(props: Props) {
  const [hoveredConv, setHoveredConv] = useState<string | null>(null)

  return (
    <div className="flex h-full flex-col">
      {/* 顶部 */}
      <div className="flex items-center justify-between border-b border-border px-4 py-3">
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="icon" onClick={props.onCancel}>
            <ArrowLeft size={18} />
          </Button>
          <h1 className="text-base font-semibold">
            {props.importStep === 'selectConv' ? '选择对话' : '选择要导入的消息'}
          </h1>
        </div>
        {props.importStep === 'selectMsgs' && (
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={props.onSelectAll}>全选</Button>
            <Button variant="outline" size="sm" onClick={props.onDeselectAll}>取消全选</Button>
            <Button variant="primary" size="sm" onClick={props.onConfirm}>
              <Check size={14} className="mr-1" /> 导入
            </Button>
          </div>
        )}
      </div>

      {/* 内容 */}
      <div className="flex-1 overflow-y-auto p-4">
        {props.importStep === 'selectConv' ? (
          /* 选择对话 */
          props.conversations.length === 0 ? (
            <div className="flex h-full items-center justify-center text-muted-foreground">
              <p className="text-sm">暂无对话</p>
            </div>
          ) : (
            <div className="mx-auto max-w-2xl space-y-2">
              {props.conversations.map((conv) => (
                <div
                  key={conv.id}
                  onClick={() => props.onSelectConversation(conv.id)}
                  onMouseEnter={() => setHoveredConv(conv.id)}
                  onMouseLeave={() => setHoveredConv(null)}
                  className="flex cursor-pointer items-center gap-3 rounded-lg border border-border p-4 transition-colors hover:bg-accent/50"
                >
                  <MessageSquare size={18} className="shrink-0 opacity-40" />
                  <div className="flex-1 min-w-0">
                    <div className="truncate text-sm font-medium">{conv.title}</div>
                    <div className="text-xs text-muted-foreground">{formatTime(conv.updatedAt)}</div>
                  </div>
                  <ChevronRight size={16} className="opacity-30" />
                </div>
              ))}
            </div>
          )
        ) : (
          /* 选择消息 */
          <div className="mx-auto max-w-2xl space-y-2">
            {props.importMessages.length === 0 ? (
              <div className="flex h-full items-center justify-center text-muted-foreground">
                <p className="text-sm">该对话没有助手消息</p>
              </div>
            ) : (
              props.importMessages.map((msg, index) => (
                <div
                  key={msg.messageId}
                  onClick={() => props.onToggleMessage(msg.messageId)}
                  className={`flex cursor-pointer items-start gap-3 rounded-lg border p-4 transition-colors ${
                    msg.isSelected ? 'border-primary bg-primary/5' : 'border-border hover:bg-accent/50'
                  }`}
                >
                  <div
                    className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded border ${
                      msg.isSelected ? 'border-primary bg-primary text-primary-foreground' : 'border-border'
                    }`}
                  >
                    {msg.isSelected && <Check size={12} />}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="mb-1 text-xs text-muted-foreground">助手消息 #{index + 1}</div>
                    <div className="line-clamp-3 text-sm">{msg.content}</div>
                  </div>
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  )
}
