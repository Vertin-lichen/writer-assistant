import { type ReactNode } from 'react'
import { X } from 'lucide-react'
import { cn } from '@/lib/utils'

interface DialogProps {
  open: boolean
  onClose: () => void
  title?: string
  children: ReactNode
  className?: string
}

export function Dialog({ open, onClose, title, children, className }: DialogProps) {
  if (!open) return null
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      <div className="absolute inset-0 bg-black/50" onClick={onClose} />
      <div
        className={cn(
          'relative z-10 flex max-h-[85vh] w-full max-w-lg flex-col rounded-lg border border-border bg-card shadow-lg',
          className,
        )}
      >
        {title && (
          <div className="mb-4 flex shrink-0 items-center justify-between border-b border-border px-6 pt-6 pb-4">
            <h2 className="text-lg font-semibold">{title}</h2>
            <button
              onClick={onClose}
              className="rounded-sm opacity-70 hover:opacity-100 transition-opacity"
            >
              <X size={18} />
            </button>
          </div>
        )}
        {/* 内容区滚动：模型行多时（如 8 个模型）整页可滚动，保存按钮可达 */}
        <div className={`flex-1 overflow-y-auto ${title ? 'px-6 pb-6' : 'p-6'}`}>{children}</div>
      </div>
    </div>
  )
}
