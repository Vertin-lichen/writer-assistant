import { useState, useRef, useEffect } from 'react'
import { ChevronDown, Check, Settings } from 'lucide-react'
import type { AppSettings, ApiProfile } from '@/types'
import { resolveActiveProfile } from '@/types'

interface Props {
  settings: AppSettings
  onUpdate: (updates: Partial<AppSettings>) => Promise<AppSettings>
  /** 跳转设置页（v2.4.3 加固：缺省空实现，避免按钮无响应） */
  onOpenSettings?: () => void
}

/** 顶部常驻方案/模型选择器：解决「到底在用哪个模型」不明确的问题 */
export function ModelSwitcher({ settings, onUpdate, onOpenSettings }: Props) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  const { profile, model } = resolveActiveProfile(settings)

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDocClick)
    return () => document.removeEventListener('mousedown', onDocClick)
  }, [])

  const switchTo = async (targetProfileId: string, targetModelId?: string) => {
    setOpen(false)
    const list = (settings.apiProfiles || []).map((p) =>
      p.id === targetProfileId && targetModelId && p.activeModelId !== targetModelId
        ? { ...p, activeModelId: targetModelId }
        : p,
    )
    const updates: Partial<AppSettings> = { apiProfiles: list }
    if (settings.activeProfileId !== targetProfileId) updates.activeProfileId = targetProfileId
    await onUpdate(updates)
  }

  if (!profile) return null

  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen(!open)}
        className="flex max-w-72 items-center gap-1.5 rounded-md border border-border bg-background px-2.5 py-1 text-xs font-medium text-foreground hover:bg-accent"
        title="切换方案 / 模型"
      >
        <span className="truncate">{profile.name}</span>
        <span className="opacity-40">·</span>
        <span className="truncate text-primary">{model?.label || profile.activeModelId || '未选择模型'}</span>
        <ChevronDown size={12} className="shrink-0 opacity-50" />
      </button>

      {open && (
        <div className="absolute right-0 top-full z-50 mt-1 max-h-96 w-72 overflow-y-auto rounded-md border border-border bg-background py-1 shadow-lg">
          {(settings.apiProfiles || []).map((p: ApiProfile) => {
            const isActiveProfile = p.id === profile.id
            return (
              <div key={p.id}>
                <div className="flex items-center gap-1 px-3 pt-2 pb-1 text-[10px] font-semibold text-muted-foreground">
                  <span className="flex-1 truncate">{p.name}</span>
                  {p.id === settings.activeProfileId && (
                    <span className="rounded bg-primary/10 px-1 py-px text-[9px] text-primary">使用中</span>
                  )}
                </div>
                {p.models.length === 0 && (
                  <div className="px-3 pb-1 text-[11px] text-muted-foreground/60">（暂无模型，请在设置中管理）</div>
                )}
                {(p.models || []).map((m) => {
                  const isActive = isActiveProfile && m.id === profile.activeModelId
                  return (
                    <button
                      key={m.id}
                      onClick={() => switchTo(p.id, m.id)}
                      className={`flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs hover:bg-accent ${
                        isActive ? 'text-primary' : 'text-foreground'
                      }`}
                    >
                      <Check size={11} className={`shrink-0 ${isActive ? 'opacity-100' : 'opacity-0'}`} />
                      <span className="flex-1 truncate">{m.label || m.id}</span>
                      <span className="shrink-0 text-[9px] text-muted-foreground/50">
                        {(m.maxContext / 1000).toFixed(0)}K
                      </span>
                    </button>
                  )
                })}
              </div>
            )
          })}
          <div className="my-1 border-t border-border" />
          <button
            onMouseDown={(e) => e.stopPropagation()}
            onClick={() => { setOpen(false); onOpenSettings?.() }}
            className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <Settings size={11} /> 管理方案与模型…
          </button>
        </div>
      )}
    </div>
  )
}
