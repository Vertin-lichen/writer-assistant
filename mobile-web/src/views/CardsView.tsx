import { useState, useEffect } from 'react'
import { get } from '../api/transport'
import { usePolling } from '../hooks/usePolling'
import type { Workspace, StoryCard } from '../types'

const CARD_TYPES: { value: string; label: string }[] = [
  { value: 'character', label: '角色' },
  { value: 'scene', label: '场景' },
  { value: 'setting', label: '设定' },
  { value: 'timeline', label: '时间线' },
  { value: 'item', label: '物品' },
]

export function CardsView() {
  const [workspaces, setWorkspaces] = useState<Workspace[]>([])
  const [selectedWsId, setSelectedWsId] = useState<string | null>(() => {
    try { return localStorage.getItem('wa_cards_ws') } catch { return null }
  })
  const [cards, setCards] = useState<StoryCard[]>([])
  const [filterType, setFilterType] = useState<string>('')
  const [selectedCard, setSelectedCard] = useState<StoryCard | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  // 加载工作区列表
  // 加载工作区列表；若已持久化选中工作区且仍有效则保留，否则回退到第一个
  useEffect(() => {
    const savedWs = (() => { try { return localStorage.getItem('wa_cards_ws') } catch { return null } })()
    get<Workspace[]>('/api/workspaces')
      .then(list => {
        setWorkspaces(list)
        const keep = savedWs && list.some(w => w.id === savedWs)
        setSelectedWsId(keep ? savedWs : (list[0]?.id ?? null))
      })
      .catch(err => setError(err.message))
  }, [])

  // 工作区或筛选变化时进入加载态，卡片列表由 usePolling 拉取并自动刷新
  useEffect(() => {
    if (selectedWsId) setLoading(true)
  }, [selectedWsId, filterType])

  usePolling<StoryCard[]>({
    fetcher: () => {
      if (!selectedWsId) return Promise.reject(new Error('未选择工作区'))
      const path = filterType
        ? `/api/cards/${selectedWsId}?type=${filterType}`
        : `/api/cards/${selectedWsId}`
      return get<StoryCard[]>(path)
    },
    onSuccess: (list) => {
      setCards(list)
      setError('')
      setLoading(false)
    },
    onError: (e) => {
      setError(e.message)
      setLoading(false)
    },
    intervalMs: 8000,
    skipWhen: () => !!selectedCard || !selectedWsId,
    deps: [selectedWsId, filterType],
  })

  // 卡片详情页
  if (selectedCard) {
    const typeLabel = CARD_TYPES.find(t => t.value === selectedCard.type)?.label || selectedCard.type
    let content: Record<string, unknown> = {}
    try {
      content = JSON.parse(selectedCard.content || '{}')
    } catch {}

    return (
      <div className="flex flex-col h-full bg-white">
        <div className="bg-white border-b border-gray-200 px-3 py-2.5 flex items-center gap-2 flex-shrink-0">
          <button onClick={() => setSelectedCard(null)} className="text-primary text-sm">
            ← 返回
          </button>
          <span className="text-sm font-medium text-gray-700">{selectedCard.name}</span>
          <span className="text-xs text-gray-400 ml-auto">{typeLabel}</span>
        </div>
        <div className="flex-1 overflow-y-auto px-4 py-3 scroll-area">
          {selectedCard.aliases && (
            <div className="mb-3">
              <div className="text-xs text-gray-400 mb-1">别名</div>
              <div className="text-sm text-gray-700">{selectedCard.aliases}</div>
            </div>
          )}
          {Object.keys(content).length > 0 ? (
            <div className="space-y-2">
              {Object.entries(content).map(([key, val]) => (
                <div key={key}>
                  <div className="text-xs text-gray-400">{key}</div>
                  <div className="text-sm text-gray-700 whitespace-pre-wrap">
                    {typeof val === 'string' ? val : JSON.stringify(val, null, 2)}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="text-sm text-gray-500 whitespace-pre-wrap">{selectedCard.content}</div>
          )}
        </div>
      </div>
    )
  }

  // 卡片列表页
  return (
    <div className="flex flex-col h-full bg-gray-50">
      {/* 工作区选择 */}
      <div className="bg-white border-b border-gray-200 px-3 py-2 flex-shrink-0">
        <select
          value={selectedWsId || ''}
          onChange={e => {
            const id = e.target.value
            setSelectedWsId(id)
            try { localStorage.setItem('wa_cards_ws', id) } catch {}
          }}
          className="w-full px-2 py-1.5 text-sm border border-gray-300 rounded-lg bg-white"
        >
          {workspaces.map(ws => (
            <option key={ws.id} value={ws.id}>{ws.name}</option>
          ))}
        </select>
      </div>

      {/* 类型筛选 */}
      <div className="bg-white border-b border-gray-200 px-2 py-1.5 flex gap-1 overflow-x-auto flex-shrink-0">
        <FilterChip active={!filterType} onClick={() => setFilterType('')} label="全部" />
        {CARD_TYPES.map(t => (
          <FilterChip key={t.value} active={filterType === t.value} onClick={() => setFilterType(t.value)} label={t.label} />
        ))}
      </div>

      {/* 卡片列表 */}
      <div className="flex-1 overflow-y-auto scroll-area">
        {loading && <div className="text-center text-gray-400 py-8 text-sm">加载中...</div>}
        {error && <div className="text-center text-red-500 py-8 text-sm">{error}</div>}
        {!loading && cards.length === 0 && !error && (
          <div className="text-center text-gray-400 py-12 text-sm">暂无卡片</div>
        )}
        {cards.map(card => {
          const typeLabel = CARD_TYPES.find(t => t.value === card.type)?.label || card.type
          return (
            <button
              key={card.id}
              onClick={() => setSelectedCard(card)}
              className="w-full bg-white px-4 py-3 border-b border-gray-100 flex items-center justify-between active:bg-gray-50"
            >
              <div className="text-left flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-xs text-primary bg-primary-light px-1.5 py-0.5 rounded">{typeLabel}</span>
                  <span className="text-sm text-gray-800 truncate">{card.name}</span>
                </div>
                {card.aliases && (
                  <div className="text-xs text-gray-400 mt-0.5 truncate">
                    {card.aliases}
                  </div>
                )}
              </div>
              <span className="text-gray-300 text-sm">›</span>
            </button>
          )
        })}
      </div>
    </div>
  )
}

function FilterChip({ active, onClick, label }: { active: boolean; onClick: () => void; label: string }) {
  return (
    <button
      onClick={onClick}
      className={`px-2.5 py-1 rounded-full text-xs whitespace-nowrap ${active ? 'bg-primary text-white' : 'bg-gray-100 text-gray-500'}`}
    >
      {label}
    </button>
  )
}
