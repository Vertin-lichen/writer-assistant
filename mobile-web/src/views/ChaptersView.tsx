import { useState, useEffect, useCallback } from 'react'
import { get } from '../api/transport'
import { usePolling } from '../hooks/usePolling'
import type { Novel, Chapter } from '../types'

export function ChaptersView() {
  const [novels, setNovels] = useState<Novel[]>([])
  const [selectedNovelId, setSelectedNovelId] = useState<string | null>(() => {
    try { return localStorage.getItem('wa_chapters_novel') } catch { return null }
  })
  const [chapters, setChapters] = useState<Chapter[]>([])
  const [selectedChapter, setSelectedChapter] = useState<Chapter | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  // C2：选中小说持久化，刷新后保持章节上下文
  const persistNovel = useCallback((id: string | null) => {
    setSelectedNovelId(id)
    try {
      if (id) localStorage.setItem('wa_chapters_novel', id)
      else localStorage.removeItem('wa_chapters_novel')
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
    setSelectedChapter(null)
    setError('')
  }, [persistNovel])

  // 选中小说后先进入加载态，章节列表由 usePolling 拉取并自动刷新
  useEffect(() => {
    if (selectedNovelId) setLoading(true)
  }, [selectedNovelId])

  usePolling<Chapter[]>({
    fetcher: () => get<Chapter[]>(`/api/chapters/${selectedNovelId}`),
    onSuccess: (list) => {
      setChapters(list)
      setError('')
      setLoading(false)
    },
    onError: (e) => {
      setError(e.message)
      setLoading(false)
    },
    intervalMs: 8000,
    skipWhen: () => selectedNovelId === null,
    deps: [selectedNovelId],
  })

  // 查看章节正文
  const openChapter = useCallback(async (id: string) => {
    setLoading(true)
    setError('')
    try {
      const ch = await get<Chapter>(`/api/chapter/${id}`)
      setSelectedChapter(ch)
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载失败')
    } finally {
      setLoading(false)
    }
  }, [])

  // 阅读页
  if (selectedChapter) {
    return (
      <div className="flex flex-col h-full bg-white">
        <div className="bg-white border-b border-gray-200 px-3 py-2.5 flex items-center gap-2 flex-shrink-0">
          <button onClick={() => setSelectedChapter(null)} className="text-primary text-sm">
            ← 返回
          </button>
          <span className="text-sm font-medium text-gray-700 truncate">
            第{selectedChapter.chapterNumber}章 {selectedChapter.title}
          </span>
        </div>
        <div className="flex-1 overflow-y-auto px-4 py-3 scroll-area">
          <div className="text-[15px] leading-relaxed text-gray-800 whitespace-pre-wrap">
            {selectedChapter.content || '（无正文）'}
          </div>
        </div>
      </div>
    )
  }

  // 章节列表页
  if (selectedNovelId) {
    return (
      <div className="flex flex-col h-full bg-gray-50">
        <div className="bg-white border-b border-gray-200 px-3 py-2.5 flex items-center gap-2 flex-shrink-0">
          <button onClick={() => { persistNovel(null); setChapters([]) }} className="text-primary text-sm">
            ← 返回
          </button>
          <span className="text-sm font-medium text-gray-700">章节列表</span>
          <span className="text-xs text-gray-400 ml-auto">{chapters.length} 章</span>
        </div>
        <div className="flex-1 overflow-y-auto scroll-area">
          {loading && <div className="text-center text-gray-400 py-8 text-sm">加载中...</div>}
          {error && <div className="text-center text-red-500 py-8 text-sm">{error}</div>}
          {!loading && chapters.length === 0 && !error && (
            <div className="text-center text-gray-400 py-12 text-sm">暂无章节</div>
          )}
          {chapters.map(ch => (
            <button
              key={ch.id}
              onClick={() => openChapter(ch.id)}
              className="w-full bg-white px-4 py-3 border-b border-gray-100 flex items-center justify-between active:bg-gray-50"
            >
              <div className="text-left">
                <div className="text-sm text-gray-800">第{ch.chapterNumber}章 {ch.title}</div>
                {ch.summary && <div className="text-xs text-gray-400 mt-0.5 truncate">{ch.summary}</div>}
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
