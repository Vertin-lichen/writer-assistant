import { useState, useEffect, useCallback } from 'react'
import { getToken, clearAuth, pair, getServerUrl } from './api/client'
import { PairView } from './views/PairView'
import { WritingView } from './views/WritingView'
import { ChaptersView } from './views/ChaptersView'
import { CardsView } from './views/CardsView'
import { InspirationsView } from './views/InspirationsView'
import { ChatView } from './views/ChatView'
import { ensureConnected, getMode, resetTransport, get, onRelayStatus, maybeRoam, isStreaming } from './api/transport'

type Tab = 'writing' | 'chapters' | 'cards' | 'inspirations' | 'chat'

const TAB_KEY = 'wa_tab'
const VALID_TABS: Tab[] = ['writing', 'chapters', 'cards', 'inspirations', 'chat']
function readTab(): Tab {
  try {
    const t = localStorage.getItem(TAB_KEY) as Tab | null
    return t && VALID_TABS.includes(t) ? t : 'writing'
  } catch {
    return 'writing'
  }
}

export default function App() {
  const [paired, setPaired] = useState(() => {
    // 扫码进入（URL 带 #code=xxxxxx）代表用户刚扫了电脑端新配对码：
    // 此时本地若残留旧 token（可能已被电脑端轮换或解除配对），一律视为未配对，
    // 交给 PairView 走扫码自动配对。否则旧 token 会让页面直接落在"● 断开"主界面，
    // 反复刷新/扫码均无效，必须手点"解除配对"才能恢复——形成"扫码永远连不上"的假象。
    try {
      if (window.location.hash.match(/code=(\d{6})/)) {
        clearAuth()
        return false
      }
    } catch { /* noop */ }
    return !!getToken()
  })
  const [tab, setTab] = useState<Tab>(readTab)
  const [online, setOnline] = useState(false)
  const [mode, setMode] = useState<'lan' | 'relay' | null>(null)

  // C1：Tab 选择持久化到 localStorage，刷新后恢复上次所在 Tab
  const changeTab = (t: Tab) => {
    setTab(t)
    try { localStorage.setItem(TAB_KEY, t) } catch {}
  }

  // 检查连接状态（P0-1：真实数据通路探测，而非仅 relay 健康检查）
  // 经传输层走完 手机→(直连/relay)→电脑17530 并校验鉴权；成功才视为"在线"。
  const checkStatus = useCallback(async () => {
    const server = getServerUrl()
    if (!server) { setOnline(false); return }
    try {
      await get('/api/settings')
      setOnline(true)
    } catch {
      setOnline(false)
    }
  }, [])

  // P0-3：订阅 relay 下发的 PC 离线/上线事件，即时更新状态栏
  useEffect(() => {
    onRelayStatus((event) => {
      if (event === 'pc_disconnected') setOnline(false)
      // pc_connected 由下一次 30s 探活或即时请求自然恢复 online
    })
  }, [])

  useEffect(() => {
    if (paired) {
      checkStatus()
      ensureConnected()
        .then(() => setMode(getMode()))
        .catch(() => setMode(null))
    }
    const interval = setInterval(() => {
      if (!paired) return
      // C3：环境切换漫游重算——LAN⇔relay 自动切换（避开打断在途流式输出）
      maybeRoam(isStreaming())
      checkStatus()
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
        <TabButton active={tab === 'writing'} onClick={() => changeTab('writing')} label="创作" icon="✍️" />
        <TabButton active={tab === 'chapters'} onClick={() => changeTab('chapters')} label="章节" icon="📖" />
        <TabButton active={tab === 'cards'} onClick={() => changeTab('cards')} label="卡片" icon="🗂" />
        <TabButton active={tab === 'inspirations'} onClick={() => changeTab('inspirations')} label="灵感" icon="💡" />
        <TabButton active={tab === 'chat'} onClick={() => changeTab('chat')} label="对话" icon="💬" />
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
