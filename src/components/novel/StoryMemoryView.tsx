import { useState, useEffect, useCallback } from 'react'
import { Save, Plus, Clock, FileText } from 'lucide-react'
import type { Novel, NovelChapterMeta, ArcSummary, PendingUpdate } from '@/types'
import { Button } from '../common/Button'
import { Input, Textarea } from '../common/Input'
import { Dialog } from '../common/Dialog'
import { PendingUpdatesView } from '../writing/PendingUpdatesView'

interface Props {
  novel: Novel
  chapters: NovelChapterMeta[]
  workspaceId: string
  onClose: () => void
  onRefresh?: () => void
}

export function StoryMemoryView({ novel, chapters, workspaceId, onClose, onRefresh }: Props) {
  const [tab, setTab] = useState<'summaries' | 'arcs' | 'pending'>('summaries')
  const [arcs, setArcs] = useState<ArcSummary[]>([])
  const [pendings, setPendings] = useState<PendingUpdate[]>([])
  const [editingSummary, setEditingSummary] = useState<string | null>(null)
  const [summaryDraft, setSummaryDraft] = useState('')
  const [showAddArc, setShowAddArc] = useState(false)
  const [newArc, setNewArc] = useState({ from: 1, to: 5, content: '' })

  const loadData = useCallback(async () => {
    const [arcList, pendingList] = await Promise.all([
      window.api.arcSummaries.list(novel.id),
      window.api.pendingUpdates.list(workspaceId, 'pending'),
    ])
    setArcs(arcList)
    const chapterIds = new Set(chapters.map((c) => c.id))
    setPendings(pendingList.filter((p) => chapterIds.has(p.chapterId)))
  }, [novel.id, workspaceId, chapters])

  useEffect(() => { loadData() }, [loadData])

  const saveSummary = async (chapterId: string) => {
    await window.api.chapters.update(chapterId, { summary: summaryDraft })
    setEditingSummary(null)
    loadData()
    onRefresh?.()
  }

  const saveArc = async (id: string, content: string) => {
    const arc = arcs.find((a) => a.id === id)
    if (arc) {
      await window.api.arcSummaries.add(novel.id, arc.fromChapter, arc.toChapter, content)
      loadData()
    }
  }

  const handleAddArc = async () => {
    if (!newArc.content.trim()) return
    await window.api.arcSummaries.add(novel.id, newArc.from, newArc.to, newArc.content)
    setNewArc({ from: 1, to: 5, content: '' })
    setShowAddArc(false)
    loadData()
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between border-b border-border px-4 py-3">
        <h2 className="text-base font-semibold">故事记忆 · {novel.title}</h2>
        <Button variant="ghost" size="sm" onClick={onClose}>关闭</Button>
      </div>

      {/* Tab 切换 */}
      <div className="flex gap-1 border-b border-border px-4 py-2">
        <TabButton active={tab === 'summaries'} onClick={() => setTab('summaries')}>
          章节摘要（{chapters.length}）
        </TabButton>
        <TabButton active={tab === 'arcs'} onClick={() => setTab('arcs')}>
          卷总结（{arcs.length}）
        </TabButton>
        <TabButton active={tab === 'pending'} onClick={() => setTab('pending')}>
          待确认（{pendings.length}）
        </TabButton>
      </div>

      <div className="flex-1 overflow-y-auto p-4">
        {tab === 'summaries' && (
          <div className="mx-auto max-w-3xl space-y-2">
            {chapters.map((ch) => (
              <div key={ch.id} className="rounded-lg border border-border p-3">
                <div className="flex items-center gap-2">
                  <span className="flex h-6 w-6 items-center justify-center rounded-full bg-secondary text-xs font-medium">
                    {ch.chapterNumber}
                  </span>
                  <span className="flex-1 truncate text-sm font-medium">{ch.title}</span>
                  <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                    {ch.charCount ? `${ch.charCount.toLocaleString()} 字` : '空白'}
                  </span>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setEditingSummary(ch.id)
                      setSummaryDraft(ch.summary || '')
                    }}
                  >
                    编辑
                  </Button>
                </div>
                {editingSummary === ch.id ? (
                  <div className="mt-2 space-y-2">
                    <textarea
                      value={summaryDraft}
                      onChange={(e) => setSummaryDraft(e.target.value)}
                      className="h-20 w-full resize-none rounded-md border border-border bg-background px-2 py-1.5 text-xs"
                      placeholder="输入章节摘要..."
                    />
                    <div className="flex gap-1">
                      <Button variant="primary" size="sm" onClick={() => saveSummary(ch.id)}>保存</Button>
                      <Button variant="ghost" size="sm" onClick={() => setEditingSummary(null)}>取消</Button>
                    </div>
                  </div>
                ) : (
                  <p className="mt-1 text-xs text-muted-foreground">
                    {ch.summary || '（无摘要，点击编辑添加）'}
                  </p>
                )}
              </div>
            ))}
          </div>
        )}

        {tab === 'arcs' && (
          <div className="mx-auto max-w-3xl space-y-2">
            {arcs.map((arc) => (
              <ArcEditor key={arc.id} arc={arc} onSave={(content) => saveArc(arc.id, content)} />
            ))}
            {arcs.length === 0 && (
              <p className="text-center text-sm text-muted-foreground py-8">暂无卷总结</p>
            )}
            <Button variant="outline" size="sm" onClick={() => setShowAddArc(true)}>
              <Plus size={14} className="mr-1" /> 添加卷总结
            </Button>
          </div>
        )}

        {tab === 'pending' && (
          <div className="mx-auto max-w-3xl">
            {pendings.length > 0 ? (
              <PendingUpdatesView
                chapterId={pendings[0].chapterId}
                workspaceId={workspaceId}
                onDone={loadData}
                onSkip={loadData}
              />
            ) : (
              <p className="text-center text-sm text-muted-foreground py-8">暂无待确认更新</p>
            )}
          </div>
        )}
      </div>

      {/* 添加卷总结 Dialog */}
      <Dialog open={showAddArc} onClose={() => setShowAddArc(false)} title="添加卷总结">
        <div className="space-y-3">
          <div className="flex gap-2">
            <div>
              <label className="mb-1 block text-xs text-muted-foreground">起始章</label>
              <Input
                type="number"
                value={String(newArc.from)}
                onChange={(e) => setNewArc({ ...newArc, from: parseInt(e.target.value) || 1 })}
                className="w-24"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-muted-foreground">结束章</label>
              <Input
                type="number"
                value={String(newArc.to)}
                onChange={(e) => setNewArc({ ...newArc, to: parseInt(e.target.value) || 1 })}
                className="w-24"
              />
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs text-muted-foreground">卷总结内容</label>
            <Textarea
              value={newArc.content}
              onChange={(e) => setNewArc({ ...newArc, content: e.target.value })}
              rows={5}
              placeholder="输入卷总结..."
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" size="sm" onClick={() => setShowAddArc(false)}>取消</Button>
            <Button variant="primary" size="sm" onClick={handleAddArc}>添加</Button>
          </div>
        </div>
      </Dialog>
    </div>
  )
}

function TabButton({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      className={`rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
        active ? 'bg-secondary text-foreground' : 'text-muted-foreground hover:text-foreground'
      }`}
    >
      {children}
    </button>
  )
}

function ArcEditor({ arc, onSave }: { arc: ArcSummary; onSave: (content: string) => void }) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(arc.content)

  return (
    <div className="rounded-lg border border-border p-3">
      <div className="flex items-center gap-2">
        <Clock size={14} className="text-muted-foreground" />
        <span className="text-sm font-medium">第{arc.fromChapter}-{arc.toChapter}章</span>
        <Button variant="ghost" size="sm" onClick={() => { setEditing(!editing); setDraft(arc.content) }}>
          {editing ? '取消' : '编辑'}
        </Button>
      </div>
      {editing ? (
        <div className="mt-2 space-y-2">
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            className="h-24 w-full resize-none rounded-md border border-border bg-background px-2 py-1.5 text-xs"
          />
          <Button variant="primary" size="sm" onClick={() => { onSave(draft); setEditing(false) }}>
            <Save size={12} className="mr-1" /> 保存
          </Button>
        </div>
      ) : (
        <p className="mt-1 text-xs text-muted-foreground whitespace-pre-wrap">{arc.content}</p>
      )}
    </div>
  )
}
