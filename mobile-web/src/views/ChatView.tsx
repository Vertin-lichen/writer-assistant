import { useState, useRef, useEffect, useCallback } from 'react'
import { get, streamSSE } from '../api/transport'
import { usePolling } from '../hooks/usePolling'
import type { SSEEvent, Conversation, Message } from '../types'

interface ChatMessage {
  role: 'user' | 'assistant'
  content: string
  reasoning?: string
}

export function ChatView() {
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [input, setInput] = useState('')
  const [streaming, setStreaming] = useState(false)
  const [streamingContent, setStreamingContent] = useState('')
  const [streamingReasoning, setStreamingReasoning] = useState('')
  const [showReasoning, setShowReasoning] = useState(false)
  const [error, setError] = useState('')
  const [searchEnabled, setSearchEnabled] = useState(true)

  // 对话列表
  const [conversations, setConversations] = useState<Conversation[]>([])
  const [currentConvId, setCurrentConvId] = useState<string | null>(() => {
    try { return localStorage.getItem('wa_chat_conv') } catch { return null }
  })
  const [showConvList, setShowConvList] = useState(false)

  const abortRef = useRef<AbortController | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)

  // C2：当前会话持久化，刷新后保持所处对话上下文（仅存会话 id，消息按需重新拉取）
  const applyConv = useCallback((convId: string | null) => {
    setCurrentConvId(convId)
    try {
      if (convId) localStorage.setItem('wa_chat_conv', convId)
      else localStorage.removeItem('wa_chat_conv')
    } catch {}
  }, [])

  // 对话列表自动刷新（静默失败，不阻塞对话功能）
  const { refresh } = usePolling<Conversation[]>({
    fetcher: () => get<Conversation[]>('/api/conversations'),
    onSuccess: (list) => setConversations(list),
    onError: () => {},
    intervalMs: 8000,
    deps: [],
  })

  // 加载某个会话的历史消息（供选择 / 挂载恢复复用）
  const loadMessages = useCallback(async (convId: string) => {
    setError('')
    try {
      const msgs = await get<Message[]>(`/api/messages/${convId}`)
      setMessages(msgs.map(m => ({
        role: m.role === 'assistant' ? 'assistant' : 'user',
        content: m.content,
        reasoning: m.reasoningContent,
      })))
    } catch {
      setMessages([])
    }
  }, [])

  // 选择对话 → 持久化并加载历史消息
  const selectConversation = useCallback(async (convId: string) => {
    setShowConvList(false)
    applyConv(convId)
    await loadMessages(convId)
  }, [applyConv, loadMessages])

  // 新对话
  const newConversation = useCallback(() => {
    setShowConvList(false)
    applyConv(null)
    setMessages([])
  }, [applyConv])

  // 挂载时若上次会话已持久化，则自动重新拉取消息恢复上下文
  const restoredConvRef = useRef<string | null>(
    (() => { try { return localStorage.getItem('wa_chat_conv') } catch { return null } })()
  )
  useEffect(() => {
    if (restoredConvRef.current) {
      loadMessages(restoredConvRef.current)
    }
  }, [loadMessages])

  // 自动滚动
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight
    }
  }, [messages, streamingContent, streamingReasoning])

  const handleSend = async () => {
    const text = input.trim()
    if (!text || streaming) return

    setInput('')
    setError('')
    setStreaming(true)
    setStreamingContent('')
    setStreamingReasoning('')
    setShowReasoning(true)

    setMessages(prev => [...prev, { role: 'user', content: text }])

    const controller = new AbortController()
    abortRef.current = controller

    let fullContent = ''
    let fullReasoning = ''

    await streamSSE('/api/chat', {
      text,
      conversationId: currentConvId || undefined,
      searchEnabled,
      inspirationFreeAccess: true,
    }, {
      onChunk: (event: SSEEvent) => {
        if (event.type === 'chat_chunk' && event.data.content) {
          fullContent += event.data.content as string
          setStreamingContent(fullContent)
        }
        if (event.type === 'reasoning_chunk' && event.data.content) {
          fullReasoning += event.data.content as string
          setStreamingReasoning(fullReasoning)
        }
        // 捕获 conversationId（新对话时 server 在 status/chat_done 事件里返回）
        if (event.data.conversationId) {
          applyConv(event.data.conversationId as string)
        }
      },
      onError: (err: Error) => setError(err.message),
      onDone: () => {
        if (fullContent) {
          setMessages(prev => [...prev, {
            role: 'assistant',
            content: fullContent,
            reasoning: fullReasoning || undefined,
          }])
        }
        setStreaming(false)
        setStreamingContent('')
        setStreamingReasoning('')
        setShowReasoning(false)
        // 刷新对话列表（如果是新对话，现在应该出现在列表里）
        refresh()
      },
    }, controller.signal)

    abortRef.current = null
  }

  const handleStop = () => {
    abortRef.current?.abort()
    if (streamingContent) {
      setMessages(prev => [...prev, { role: 'assistant', content: streamingContent + '\n\n[已停止]' }])
    }
    setStreaming(false)
    setStreamingContent('')
    setStreamingReasoning('')
    setShowReasoning(false)
  }

  return (
    <div className="flex flex-col h-full bg-gray-50">
      {/* 顶部对话标题栏 */}
      <div className="bg-white border-b border-gray-200 px-3 py-2 flex items-center justify-between flex-shrink-0">
        <button
          onClick={() => setShowConvList(!showConvList)}
          className="text-primary text-sm flex items-center gap-1"
        >
          {showConvList ? '✕ 关闭' : '☰ 对话列表'}
        </button>
        <span className="text-sm text-gray-600 truncate flex-1 text-center px-2">
          {currentConvId
            ? conversations.find(c => c.id === currentConvId)?.title || '对话'
            : '新对话'}
        </span>
        <button onClick={newConversation} className="text-primary text-sm">+ 新建</button>
      </div>

      {/* 对话列表抽屉 */}
      {showConvList && (
        <div className="bg-white border-b border-gray-200 max-h-60 overflow-y-auto scroll-area">
          {conversations.length === 0 && (
            <div className="text-center text-gray-400 py-4 text-sm">暂无历史对话</div>
          )}
          {conversations.map(conv => (
            <button
              key={conv.id}
              onClick={() => selectConversation(conv.id)}
              className={`w-full px-4 py-2.5 border-b border-gray-100 text-left active:bg-gray-50 ${currentConvId === conv.id ? 'bg-primary-light' : ''}`}
            >
              <div className="text-sm text-gray-800 truncate">{conv.title}</div>
              <div className="text-xs text-gray-400 mt-0.5">
                {new Date(conv.updatedAt).toLocaleString()}
              </div>
            </button>
          ))}
        </div>
      )}

      {/* 消息列表 */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto px-3 py-3 space-y-3 scroll-area">
        {messages.length === 0 && !streaming && (
          <div className="text-center text-gray-400 mt-20">
            <div className="text-3xl mb-2">💬</div>
            <p className="text-sm">输入消息开始对话</p>
            <p className="text-xs mt-1 text-gray-300">可点击顶部「对话列表」继续历史对话</p>
          </div>
        )}

        {messages.map((msg, i) => (
          <MessageBubble key={i} msg={msg} />
        ))}

        {streaming && (
          <div className="flex flex-col gap-1">
            {showReasoning && streamingReasoning && (
              <details className="text-xs text-gray-400 bg-gray-100 rounded-lg p-2" open>
                <summary className="cursor-pointer">思考过程</summary>
                <div className="mt-1 whitespace-pre-wrap italic">{streamingReasoning}</div>
              </details>
            )}
            <MessageBubble msg={{ role: 'assistant', content: streamingContent || '...' }} />
          </div>
        )}

        {error && (
          <div className="text-center text-red-500 text-sm bg-red-50 rounded-lg p-2">{error}</div>
        )}
      </div>

      {/* 输入区 */}
      <div className="bg-white border-t border-gray-200 px-3 py-2 flex-shrink-0">
        <div className="flex items-center gap-2 mb-1.5">
          <button
            onClick={() => setSearchEnabled(!searchEnabled)}
            className={`text-xs px-2 py-0.5 rounded-full ${searchEnabled ? 'bg-primary text-white' : 'bg-gray-100 text-gray-400'}`}
          >
            🌐 联网 {searchEnabled ? '开' : '关'}
          </button>
          <span className="text-xs text-gray-300">灵感自由访问已默认开启</span>
        </div>
        <div className="flex items-end gap-2">
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                handleSend()
              }
            }}
            placeholder="输入消息..."
            rows={1}
            className="flex-1 px-3 py-2 border border-gray-300 rounded-lg resize-none text-base max-h-24 focus:outline-none focus:border-primary"
            style={{ minHeight: '40px' }}
            disabled={streaming}
          />
          {streaming ? (
            <button onClick={handleStop} className="px-4 py-2 bg-red-500 text-white rounded-lg text-sm font-medium flex-shrink-0">
              停止
            </button>
          ) : (
            <button
              onClick={handleSend}
              disabled={!input.trim()}
              className="px-4 py-2 bg-primary text-white rounded-lg text-sm font-medium disabled:opacity-50 flex-shrink-0"
            >
              发送
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

function MessageBubble({ msg }: { msg: ChatMessage }) {
  const [showReasoning, setShowReasoning] = useState(false)
  const isUser = msg.role === 'user'

  return (
    <div className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}>
      <div className={`max-w-[85%] ${isUser ? 'bg-primary text-white' : 'bg-white text-gray-800'} rounded-2xl px-3.5 py-2 shadow-sm`}>
        {msg.reasoning && (
          <div className="mb-1.5">
            <button
              onClick={() => setShowReasoning(!showReasoning)}
              className={`text-xs ${isUser ? 'text-white/70' : 'text-gray-400'} underline`}
            >
              {showReasoning ? '收起思考' : '展开思考'}
            </button>
            {showReasoning && (
              <div className={`mt-1 text-xs whitespace-pre-wrap italic ${isUser ? 'text-white/80' : 'text-gray-500'}`}>
                {msg.reasoning}
              </div>
            )}
          </div>
        )}
        <div className="text-[15px] leading-relaxed whitespace-pre-wrap break-words">{msg.content}</div>
      </div>
    </div>
  )
}
