import { useState, useRef, useEffect } from 'react'
import { ChevronDown, Plus, Copy, Trash2, Settings, Check } from 'lucide-react'
import type { Workspace, WorkspacePolicies } from '@/types'
import { DEFAULT_WORKSPACE_ID } from '@/types'
import { Button } from '../common/Button'
import { Input } from '../common/Input'
import { Dialog } from '../common/Dialog'

interface Props {
  workspaces: Workspace[]
  current: Workspace | null
  onSwitch: (ws: Workspace) => void
  onCreate: (name: string, novelTitle?: string) => void
  onDuplicate: (id: string, newName?: string) => void
  onDelete: (id: string) => void
  onUpdatePolicies: (id: string, policies: Partial<WorkspacePolicies>) => void
}

export function WorkspaceSwitcher(props: Props) {
  const [open, setOpen] = useState(false)
  const [showCreate, setShowCreate] = useState(false)
  const [showPolicies, setShowPolicies] = useState(false)
  const [newName, setNewName] = useState('')
  const [newNovelTitle, setNewNovelTitle] = useState('')
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onClick)
    return () => document.removeEventListener('mousedown', onClick)
  }, [])

  const cur = props.current

  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-1.5 rounded-md border border-border bg-secondary/30 px-3 py-1.5 text-sm font-medium hover:bg-accent transition-colors max-w-[200px]"
      >
        <span className="truncate">{cur?.name || '未选择工作区'}</span>
        <ChevronDown size={14} className="shrink-0 opacity-60" />
      </button>

      {open && (
        <div className="absolute left-0 top-full z-50 mt-1 w-72 rounded-lg border border-border bg-card shadow-lg">
          <div className="max-h-64 overflow-y-auto p-1">
            {props.workspaces.map((ws) => (
              <div
                key={ws.id}
                className={`group flex items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-accent ${
                  cur?.id === ws.id ? 'bg-accent/50' : ''
                }`}
              >
                <button
                  onClick={() => {
                    props.onSwitch(ws)
                    setOpen(false)
                  }}
                  className="flex flex-1 items-center gap-2 truncate text-left"
                >
                  {cur?.id === ws.id && <Check size={14} className="shrink-0 text-primary" />}
                  <span className="truncate">{ws.name}</span>
                  {ws.id === DEFAULT_WORKSPACE_ID && (
                    <span className="shrink-0 rounded bg-secondary px-1 text-xs text-muted-foreground">默认</span>
                  )}
                </button>
                <button
                  onClick={() => props.onDuplicate(ws.id, `${ws.name} · 分支`)}
                  className="opacity-0 group-hover:opacity-60 hover:opacity-100"
                  title="复制分支"
                >
                  <Copy size={13} />
                </button>
                {ws.id !== DEFAULT_WORKSPACE_ID && (
                  <button
                    onClick={() => {
                      if (confirm(`确定删除工作区「${ws.name}」及其下所有小说/卡片/对话？此操作不可撤销。`)) {
                        props.onDelete(ws.id)
                      }
                    }}
                    className="opacity-0 group-hover:opacity-60 hover:opacity-100"
                    title="删除"
                  >
                    <Trash2 size={13} className="text-destructive" />
                  </button>
                )}
              </div>
            ))}
          </div>
          <div className="border-t border-border p-1">
            <button
              onClick={() => {
                setNewName('')
                setNewNovelTitle('')
                setShowCreate(true)
                setOpen(false)
              }}
              className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-accent"
            >
              <Plus size={14} /> 新建工作区
            </button>
            {cur && (
              <button
                onClick={() => {
                  setShowPolicies(true)
                  setOpen(false)
                }}
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-accent"
              >
                <Settings size={14} /> 工作区策略
              </button>
            )}
          </div>
        </div>
      )}

      {/* 新建工作区 */}
      <Dialog open={showCreate} onClose={() => setShowCreate(false)} title="新建工作区">
        <div className="space-y-3">
          <div>
            <label className="mb-1 block text-xs text-muted-foreground">工作区名称</label>
            <Input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="如：临水城纪事"
              autoFocus
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-muted-foreground">同步创建小说（可选）</label>
            <Input
              value={newNovelTitle}
              onChange={(e) => setNewNovelTitle(e.target.value)}
              placeholder="小说标题"
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" size="sm" onClick={() => setShowCreate(false)}>取消</Button>
            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                if (newName.trim()) {
                  props.onCreate(newName.trim(), newNovelTitle.trim() || undefined)
                  setShowCreate(false)
                }
              }}
            >
              创建
            </Button>
          </div>
        </div>
      </Dialog>

      {/* 策略设置 */}
      {cur && (
        <PoliciesDialog
          workspace={cur}
          open={showPolicies}
          onClose={() => setShowPolicies(false)}
          onUpdate={(p) => props.onUpdatePolicies(cur.id, p)}
        />
      )}
    </div>
  )
}

function PoliciesDialog({
  workspace,
  open,
  onClose,
  onUpdate,
}: {
  workspace: Workspace
  open: boolean
  onClose: () => void
  onUpdate: (p: Partial<WorkspacePolicies>) => void
}) {
  const [p, setP] = useState<WorkspacePolicies>(workspace.policies)

  useEffect(() => {
    setP(workspace.policies)
  }, [workspace])

  const numField = (key: keyof WorkspacePolicies, label: string, hint: string) => (
    <div>
      <label className="mb-1 block text-xs text-muted-foreground">{label}</label>
      <Input
        type="number"
        value={String(p[key])}
        onChange={(e) => setP({ ...p, [key]: Number(e.target.value) })}
      />
      <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>
    </div>
  )

  return (
    <Dialog open={open} onClose={onClose} title={`策略设置 · ${workspace.name}`} className="max-w-xl">
      <div className="grid grid-cols-2 gap-4">
        {numField('arcSummaryInterval', '卷总结间隔', '每 N 章生成一次卷总结')}
        {numField('recentSummaryWindow', '摘要窗口', '注入最近 N 章摘要')}
        {numField('fullTextChapters', '全文注入', '注入最近 N 章全文')}
        {numField('contextTokenBudget', 'Token 预算', '上下文 token 上限')}
      </div>
      <div className="mt-4 space-y-2">
        <div>
          <label className="mb-1 block text-xs text-muted-foreground">写正文档位</label>
          <select
            value={p.writingMode}
            onChange={(e) => setP({ ...p, writingMode: e.target.value as WorkspacePolicies['writingMode'] })}
            className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
          >
            <option value="fast">快速</option>
            <option value="think">思考</option>
            <option value="deep_think">深度思考</option>
          </select>
        </div>
        <div>
          <label className="mb-1 block text-xs text-muted-foreground">摘要/抽取档位</label>
          <select
            value={p.summaryMode}
            onChange={(e) => setP({ ...p, summaryMode: e.target.value as WorkspacePolicies['summaryMode'] })}
            className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
          >
            <option value="fast">快速</option>
            <option value="think">思考</option>
            <option value="deep_think">深度思考</option>
          </select>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={p.autoUpdateCards}
            onChange={(e) => setP({ ...p, autoUpdateCards: e.target.checked })}
          />
          卡片变更免确认（默认开启确认制）
        </label>
      </div>
      <div className="mt-5 flex justify-end gap-2">
        <Button variant="outline" size="sm" onClick={onClose}>取消</Button>
        <Button variant="primary" size="sm" onClick={() => { onUpdate(p); onClose() }}>保存</Button>
      </div>
    </Dialog>
  )
}
