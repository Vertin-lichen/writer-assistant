import { useState, useEffect, useCallback } from 'react'
import { get, post } from '../api/transport'
import { usePolling } from '../hooks/usePolling'
import type { Novel, Inspiration } from '../types'

/**
 * 手机端灵感视图（与 ChaptersView 风格一致）
 *
 * 三级结构：
 * 1. 选小说
 * 2. 灵感列表（GET /api/inspirations/:novelId，元数据：标题/标签/置顶/更新时间）
 * 3. 详情（GET /api/inspiration/:id，含正文，可编辑保存 PUT）
 * 顶部「新建」→ 弹表单 → POST /api/inspiration
 *
 * 正文走服务端文件存储（与桌面端一致）；默认放开灵感读取/改动（server 已强制）。
 */
export function InspirationsView() {
  const [novels, setNovels] = useState<Novel[]>([])
  const [selectedNovelId, setSelectedNovelId] = useState<string | null>(() => {
    try { return localStorage.getItem('wa_inspirations_novel') } catch { return null }
  })
  const selectedNovel = novels.find(n => n.id === selectedNovelId) || null
  const [inspirations, setInspirations] = useState<Inspiration[]>([])
  const [selected, setSelected] = useState<Inspiration | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [showEditor, setShowEditor] = useState(false)
  const [editorTitle, setEditorTitle] = useState('')
  const [editorTags, setEditorTags] = useState('')
  const [editorContent, setEditorContent] = useState('')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  // C2：选中小说持久化，刷新后保持灵感上下文
  const persistNovel = useCallback((id: string | null) => {
    setSelectedNovelId(id)
    try {
      if (id) localStorage.setItem('wa_inspirations_novel', id)
      else localStorage.removeItem('wa_inspirations_novel')
    } catch {}
  }, [])

  // 加载小说列表
  useEffect(() => {
    get<Novel[]>('/api/novels')
      .then(setNovels)
      .catch(err => setError(err.message))
  }, [])

  // 切换小说
  const selectNovel = useCallback((novelId: string) => {
    persistNovel(novelId)
    setSelected(null)
    setShowEditor(false)
    setError('')
  }, [persistNovel])

  // 选中小说后先进入加载态，灵感列表由 usePolling 拉取并自动刷新
  useEffect(() => {
    if (selectedNovelId) setLoading(true)
  }, [selectedNovelId])

  const { refresh } = usePolling<Inspiration[]>({
    fetcher: () => get<Inspiration[]>(`/api/inspirations/${selectedNovelId}`),
    onSuccess: (list) => {
      setInspirations(list)
      setError('')
      setLoading(false)
    },
    onError: (e) => {
      setError(e.message)
      setLoading(false)
    },
    intervalMs: 8000,
    skipWhen: () => selectedNovelId === null || showEditor || selected !== null,
    deps: [selectedNovelId],
  })

  // 查看详情（含正文）
  const openInspiration = useCallback(async (id: string) => {
    setLoading(true)
    setError('')
    try {
      const item = await get<Inspiration>(`/api/inspiration/${id}`)
      setSelected(item)
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载失败')
    } finally {
      setLoading(false)
    }
  }, [])

  // 打开编辑器（新建 or 编辑）
  const openNewEditor = () => {
    setEditingId(null)
    setEditorTitle('')
    setEditorTags('')
    setEditorContent('')
    setShowEditor(true)
  }

  const openEditEditor = (item: Inspiration) => {
    setEditingId(item.id)
    setEditorTitle(item.title)
    setEditorTags(item.tags || '')
    setEditorContent(item.content || '')
    setShowEditor(true)
  }

  // 保存（新建 POST / 编辑 PUT）
  const handleSave = async () => {
    if (!selectedNovelId) return
    if (!editorTitle.trim()) {
      setError('请填写标题')
      return
    }
    setSaving(true)
    setError('')
    try {
      const payload = {
        novelId: selectedNovelId,
        workspaceId: selectedNovel?.workspaceId || 'ws_default',
        title: editorTitle.trim(),
        tags: editorTags.trim(),
        content: editorContent,
        pinned: false,
      }
      if (editingId) {
        await post<Inspiration>(`/api/inspiration/${editingId}`, {
          title: payload.title,
          tags: payload.tags,
          content: payload.content,
        })
      } else {
        await post<Inspiration>('/api/inspiration', payload)
      }
      setShowEditor(false)
      setSelected(null)
      // 关闭弹窗后再刷新一次（此时 skipWhen 已失效），更快看到新条目
      setTimeout(refresh, 0)
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败')
    } finally {
      setSaving(false)
    }
  }

  // 编辑器
  if (showEditor) {
    return (
      <div className="flex flex-col h-full bg-gray-50">
        <div className="bg-white border-b border-gray-200 px-3 py-2.5 flex items-center gap-2 flex-shrink-0">
          <button onClick={() => setShowEditor(false)} className="text-primary text-sm">← 返回</button>
          <span className="text-sm font-medium text-gray-700">{editingId ? '编辑灵感' : '新建灵感'}</span>
          <button
            onClick={handleSave}
            disabled={saving}
            className="text-primary text-sm font-medium ml-auto disabled:opacity-50"
          >
            {saving ? '保存中...' : '保存'}
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-3 py-3 space-y-3 scroll-area">
          {error && <div className="text-center text-red-500 text-sm bg-red-50 rounded-lg p-2">{error}</div>}
          <input
            value={editorTitle}
            onChange={e => setEditorTitle(e.target.value)}
            placeholder="标题"
            className="w-full px-3 py-2 border border-gray-300 rounded-lg text-base focus:outline-none focus:border-primary"
          />
          <input
            value={editorTags}
            onChange={e => setEditorTags(e.target.value)}
            placeholder="标签（逗号分隔，可选）"
            className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-primary"
          />
          <textarea
            value={editorContent}
            onChange={e => setEditorContent(e.target.value)}
            placeholder="灵感内容..."
            rows={12}
            className="w-full px-3 py-2 border border-gray-300 rounded-lg text-base resize-none focus:outline-none focus:border-primary"
            style={{ minHeight: '200px' }}
          />
        </div>
      </div>
    )
  }

  // 详情页
  if (selected) {
    return (
      <div className="flex flex-col h-full bg-white">
        <div className="bg-white border-b border-gray-200 px-3 py-2.5 flex items-center gap-2 flex-shrink-0">
          <button onClick={() => setSelected(null)} className="text-primary text-sm">← 返回</button>
          <span className="text-sm font-medium text-gray-700 truncate flex-1">{selected.title}</span>
          <button onClick={() => openEditEditor(selected)} className="text-primary text-sm">编辑</button>
        </div>
        <div className="flex-1 overflow-y-auto px-4 py-3 scroll-area">
          {selected.tags && (
            <div className="text-xs text-gray-400 mb-2">
              🏷 {selected.tags}
            </div>
          )}
          <div className="text-[15px] leading-relaxed text-gray-800 whitespace-pre-wrap">
            {selected.content || '（无正文）'}
          </div>
          <div className="text-xs text-gray-300 mt-4">
            {selected.pinned ? '📌 已置顶 · ' : ''}更新于 {new Date(selected.updatedAt).toLocaleString()}
          </div>
        </div>
      </div>
    )
  }

  // 灵感列表页
  if (selectedNovelId) {
    return (
      <div className="flex flex-col h-full bg-gray-50">
        <div className="bg-white border-b border-gray-200 px-3 py-2.5 flex items-center gap-2 flex-shrink-0">
          <button onClick={() => { persistNovel(null); setInspirations([]) }} className="text-primary text-sm">
            ← 返回
          </button>
          <span className="text-sm font-medium text-gray-700">灵感列表</span>
          <span className="text-xs text-gray-400 ml-auto">{inspirations.length} 条</span>
          <button onClick={openNewEditor} className="text-primary text-sm font-medium">＋新建</button>
        </div>
        <div className="flex-1 overflow-y-auto scroll-area">
          {error && <div className="text-center text-red-500 py-8 text-sm">{error}</div>}
          {loading && <div className="text-center text-gray-400 py-8 text-sm">加载中...</div>}
          {!loading && inspirations.length === 0 && !error && (
            <div className="text-center text-gray-400 py-12 text-sm">暂无灵感笔记<br />点击右上角「＋新建」</div>
          )}
          {inspirations.map(n => (
            <button
              key={n.id}
              onClick={() => openInspiration(n.id)}
              className="w-full bg-white px-4 py-3 border-b border-gray-100 flex items-center justify-between active:bg-gray-50"
            >
              <div className="text-left">
                <div className="text-sm text-gray-800">
                  {n.pinned ? '📌 ' : ''}{n.title}
                </div>
                <div className="text-xs text-gray-400 mt-0.5 truncate">
                  {n.tags ? `🏷 ${n.tags} · ` : ''}{new Date(n.updatedAt).toLocaleString()}
                </div>
              </div>
              <span className="text-gray-300 text-sm">›</span>
            </button>
          ))}
        </div>
      </div>
    )
  }

  // 小说选择页
  return (
    <div className="flex flex-col h-full bg-gray-50">
      <div className="bg-white border-b border-gray-200 px-3 py-2.5 flex-shrink-0">
        <span className="text-sm font-medium text-gray-700">选择小说</span>
      </div>
      <div className="flex-1 overflow-y-auto scroll-area">
        {novels.length === 0 && !error && (
          <div className="text-center text-gray-400 py-12 text-sm">暂无小说</div>
        )}
        {novels.map(novel => (
          <button
            key={novel.id}
            onClick={() => selectNovel(novel.id)}
            className="w-full bg-white px-4 py-3 border-b border-gray-100 flex items-center justify-between active:bg-gray-50"
          >
            <div className="text-left">
              <div className="text-sm text-gray-800">{novel.title}</div>
              <div className="text-xs text-gray-400 mt-0.5">
                {new Date(novel.updatedAt).toLocaleDateString()}
              </div>
            </div>
            <span className="text-gray-300 text-sm">›</span>
          </button>
        ))}
      </div>
    </div>
  )
}
