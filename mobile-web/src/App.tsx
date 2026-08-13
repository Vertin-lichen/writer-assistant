import { useState, useEffect, useCallback } from 'react'
import { getToken, clearAuth, checkHealth, pair, getServerUrl } from './api/client'
import { PairView } from './views/PairView'
import { WritingView } from './views/WritingView'
import { ChaptersView } from './views/ChaptersView'
import { CardsView } from './views/CardsView'
import { InspirationsView } from './views/InspirationsView'
import { ChatView } from './views/ChatView'
import { ensureConnected, getMode, resetTransport } from './api/transport'

type Tab = 'writing' | 'chapters' | 'cards' | 'inspirations' | 'chat'

export default function App() {
  const [paired, setPaired] = useState(() => !!getToken())
  const [tab, setTab] = useState<Tab>('writing')
  const [online, setOnline] = useState(false)
  const [mode, setMode] = useState<'lan' | 'relay' | null>(null)

  // 检查连接状态
  const checkStatus = useCallback(async () => {
    const server = getServerUrl()
    if (!server) return
    try {
      await checkHealth(server)
      setOnline(true)
    } catch {
      setOnline(false)
    }
  }, [])

  useEffect(() => {
    if (paired) {
      checkStatus()
      ensureConnected()
        .then(() => setMode(getMode()))
        .catch(() => setMode(null))
    }
    const interval = setInterval(() => {
      if (paired) checkStatus()
    }, 30000)
    return () => clearInterval(interval)
  }, [paired, checkStatus])

  if (!paired) {
    return <PairView onPaired={() => { setPaired(true); checkStatus() }} />
  }

  return (
    <div className="flex flex-col h-full">
      {/* 顶部状态栏 */}
      <header className="bg-primary text-white px-4 py-2.5 flex items-center justify-between flex-shrink-0">
        <span className="text-base font-medium">作家助手</span>
        <div className="flex items-center gap-3">
          <span className={`text-xs ${online ? 'text-green-300' : 'text-red-300'}`}>
            {online ? '● 已连接' : '● 断开'}
          </span>
          {mode && (
            <span className="text-xs text-white/70 bg-white/10 rounded px-1.5 py-0.5">
              {mode === 'lan' ? '直连' : '中转'}
            </span>
          )}
          <button
            onClick={() => { resetTransport(); clearAuth(); setPaired(false); setMode(null) }}
            className="text-xs text-white/70"
          >
            解除配对
          </button>
        </div>
      </header>

      {/* 内容区 */}
      <main className="flex-1 overflow-hidden">
        {tab === 'writing' && <WritingView />}
        {tab === 'chapters' && <ChaptersView />}
        {tab === 'cards' && <CardsView />}
        {tab === 'inspirations' && <InspirationsView />}
        {tab === 'chat' && <ChatView />}
      </main>

      {/* 底部 Tab 导航 */}
      <nav className="bg-white border-t border-gray-200 flex flex-shrink-0">
        <TabButton active={tab === 'writing'} onClick={() => setTab('writing')} label="创作" icon="✍️" />
        <TabButton active={tab === 'chapters'} onClick={() => setTab('chapters')} label="章节" icon="📖" />
        <TabButton active={tab === 'cards'} onClick={() => setTab('cards')} label="卡片" icon="🗂" />
        <TabButton active={tab === 'inspirations'} onClick={() => setTab('inspirations')} label="灵感" icon="💡" />
        <TabButton active={tab === 'chat'} onClick={() => setTab('chat')} label="对话" icon="💬" />
      </nav>
    </div>
  )
}

function TabButton({ active, onClick, label, icon }: { active: boolean; onClick: () => void; label: string; icon: string }) {
  return (
    <button
      onClick={onClick}
      className={`flex-1 flex flex-col items-center py-2 ${active ? 'text-primary' : 'text-gray-400'}`}
    >
      <span className="text-lg">{icon}</span>
      <span className="text-xs mt-0.5">{label}</span>
    </button>
  )
}
