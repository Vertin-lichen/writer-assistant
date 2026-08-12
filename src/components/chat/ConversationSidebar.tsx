import { useState, useRef, useEffect } from 'react'
import { MessageSquare, Plus, Trash2, Settings, Menu, X } from 'lucide-react'
import type { Conversation } from '@/types'
import { cn, formatTime } from '@/lib/utils'
import { Button } from '../common/Button'

interface Props {
  conversations: Conversation[]
  currentId: string | null
  onSelect: (conv: Conversation) => void
  onCreate: () => void
  onDelete: (id: string) => void
  onOpenSettings: () => void
}

export function ConversationSidebar({ conversations, currentId, onSelect, onCreate, onDelete, onOpenSettings }: Props) {
  const [collapsed, setCollapsed] = useState(false)

  if (collapsed) {
    return (
      <div className="flex h-full w-12 flex-col items-center py-4 border-r border-border bg-secondary/30">
        <Button variant="ghost" size="icon" onClick={() => setCollapsed(false)}>
          <Menu size={18} />
        </Button>
        <Button variant="ghost" size="icon" className="mt-2" onClick={onCreate}>
          <Plus size={18} />
        </Button>
      </div>
    )
  }

  return (
    <div className="flex h-full w-64 flex-col border-r border-border bg-secondary/30">
      {/* 顶部 */}
      <div className="flex items-center justify-between p-3">
        <span className="text-sm font-semibold text-foreground">对话列表</span>
        <Button variant="ghost" size="icon" onClick={() => setCollapsed(true)}>
          <X size={16} />
        </Button>
      </div>

      {/* 新建按钮 */}
      <div className="px-3 pb-2">
        <Button variant="primary" className="w-full" onClick={onCreate}>
          <Plus size={16} className="mr-1" /> 新建对话
        </Button>
      </div>

      {/* 对话列表 */}
      <div className="flex-1 overflow-y-auto px-2">
        {conversations.length === 0 ? (
          <div className="py-8 text-center text-sm text-muted-foreground">暂无对话</div>
        ) : (
          conversations.map((conv) => (
            <div
              key={conv.id}
              onClick={() => onSelect(conv)}
              className={cn(
                'group flex cursor-pointer items-center gap-2 rounded-md px-3 py-2.5 text-sm transition-colors',
                currentId === conv.id
                  ? 'bg-accent text-accent-foreground'
                  : 'hover:bg-accent/50',
              )}
            >
              <MessageSquare size={14} className="shrink-0 opacity-60" />
              <div className="flex-1 truncate">
                <div className="truncate">{conv.title}</div>
                <div className="text-xs text-muted-foreground">{formatTime(conv.updatedAt)}</div>
              </div>
              <button
                onClick={(e) => {
                  e.stopPropagation()
                  onDelete(conv.id)
                }}
                className="opacity-0 group-hover:opacity-60 hover:opacity-100 transition-opacity"
              >
                <Trash2 size={14} className="text-destructive" />
              </button>
            </div>
          ))
        )}
      </div>

      {/* 底部设置按钮 */}
      <div className="border-t border-border p-3">
        <Button variant="ghost" className="w-full justify-start" onClick={onOpenSettings}>
          <Settings size={16} className="mr-2" /> 设置
        </Button>
      </div>
    </div>
  )
}
