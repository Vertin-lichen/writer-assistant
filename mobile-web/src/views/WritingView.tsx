import { useState, useRef, useEffect, useCallback } from 'react'
import { get, streamSSE } from '../api/client'
import type { SSEEvent, Novel, Conversation, Message } from '../types'

interface ChatMessage {
  role: 'user' | 'assistant'
  content: string
  reasoning?: string
  toolCalls?: { name: string; args: Record<string, unknown>; result?: string }[]
  chapterCreated?: { title: string; chapterNumber: number }
}

export function WritingView() {
  const [novels, setNovels] = useState<Novel[]>([])
  const [selectedNovelId, setSelectedNovelId] = useState<string>('')
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [input, setInput] = useState('')
  const [streaming, setStreaming] = useState(false)
  const [streamingContent, setStreamingContent] = useState('')
  const [streamingReasoning, setStreamingReasoning] = useState('')
  const [streamingTools, setStreamingTools] = useState<{ name: string; args: Record<string, unknown>; result?: string }[]>([])
  const [error, setError] = useState('')

  const [conversations, setConversations] = useState<Conversation[]>([])
  const [currentConvId, setCurrentConvId] = useState<string | null>(null)
  const [showConvList, setShowConvList] = useState(false)

  const abortRef = useRef<AbortController | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)

  // 加载小说列表
  useEffect(() => {
    get<Novel[]>('/api/novels').then(list => {
      setNovels(list)
      if (list.length > 0 && !selectedNovelId) setSelectedNovelId(list[0].id)
    }).catch(() => {})
  }, [])

  // 加载对话列表
  const loadConversations = useCallback(async () => {
    try { setConversations(await get<Conversation[]>('/api/conversations')) } catch {}
  }, [])
  useEffect(() => { loadConversations() }, [loadConversations])

  // 选择对话
  const selectConversation = useCallback(async (convId: string) => {
    setShowConvList(false)
    setCurrentConvId(convId)
    try {
      const msgs = await get<Message[]>(`/api/messages/${convId}`)
      setMessages(msgs.map(m => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content, reasoning: m.reasoningContent })))
    } catch { setMessages([]) }
  }, [])

  const newConversation = () => { setShowConvList(false); setCurrentConvId(null); setMessages([]) }

  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight
  }, [messages, streamingContent, streamingReasoning, streamingTools])

  const selectedNovel = novels.find(n => n.id === selectedNovelId)

  const handleSend = async () => {
    const text = input.trim()
    if (!text || streaming || !selectedNovelId) return

    setInput('')
    setError('')
    setStreaming(true)
    setStreamingContent('')
    setStreamingReasoning('')
    setStreamingTools([])
    setMessages(prev => [...prev, { role: 'user', content: text }])

    const controller = new AbortController()
    abortRef.current = controller

    let fullContent = ''
    let fullReasoning = ''
    const tools: { name: string; args: Record<string, unknown>; result?: string }[] = []

    await streamSSE('/api/writing', {
      text,
      novelId: selectedNovelId,
      workspaceId: selectedNovel?.workspaceId || '',
      mode: 'writing',
      conversationId: currentConvId || undefined,
      searchEnabled: true,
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
        if (event.type === 'tool_call') {
          tools.push({ name: event.data.name as string, args: event.data.args as Record<string, unknown> })
          setStreamingTools([...tools])
        }
        if (event.type === 'tool_result') {
          const t = tools[tools.length - 1]
          if (t) t.result = event.data.result as string
          setStreamingTools([...tools])
        }
        if (event.type === 'chapter_created') {
          // 章节创建通知
          setStreamingTools(prev => [...prev])
        }
        if (event.data.conversationId) {
          setCurrentConvId(event.data.conversationId as string)
        }
      },
      onError: (err: Error) => setError(err.message),
      onDone: () => {
        if (fullContent || tools.length > 0) {
          setMessages(prev => [...prev, {
            role: 'assistant',
            content: fullContent || '(无正文输出，已通过工具完成操作)',
            reasoning: fullReasoning || undefined,
            toolCalls: tools.length > 0 ? tools : undefined,
          }])
        }
        setStreaming(false)
        setStreamingContent('')
        setStreamingReasoning('')
        setStreamingTools([])
        loadConversations()
      },
    }, controller.signal)
    abortRef.current = null
  }

  const handleStop = () => {
    abortRef.current?.abort()
    if (streamingContent) {
      setMessages(prev => [...prev, { role: 'assistant', content: streamingContent + '\n\n[已停止]', toolCalls: streamingTools.length > 0 ? streamingTools : undefined }])
    }
    setStreaming(false); setStreamingContent(''); setStreamingReasoning(''); setStreamingTools([])
  }

  return (
    <div className="flex flex-col h-full bg-gray-50">
      {/* 顶部：小说选择 + 对话列表 */}
      <div className="bg-white border-b border-gray-200 px-3 py-2 flex items-center gap-2 flex-shrink-0">
        <select
          value={selectedNovelId}
          onChange={e => setSelectedNovelId(e.target.value)}
          className="text-sm border border-gray-300 rounded-lg px-2 py-1 flex-1 min-w-0"
        >
          <option value="">选择小说...</option>
          {novels.map(n => <option key={n.id} value={n.id}>{n.title}</option>)}
        </select>
        <button onClick={() => setShowConvList(!showConvList)} className="text-primary text-sm whitespace-nowrap">
          {showConvList ? '✕' : '☰'}
        </button>
        <button onClick={newConversation} className="text-primary text-sm whitespace-nowrap">+</button>
      </div>

      {/* 对话列表 */}
      {showConvList && (
        <div className="bg-white border-b border-gray-200 max-h-48 overflow-y-auto scroll-area">
          {conversations.length === 0 && <div className="text-center text-gray-400 py-3 text-sm">暂无历史对话</div>}
          {conversations.map(conv => (
            <button key={conv.id} onClick={() => selectConversation(conv.id)}
              className={`w-full px-4 py-2 border-b border-gray-100 text-left active:bg-gray-50 ${currentConvId === conv.id ? 'bg-primary-light' : ''}`}>
              <div className="text-sm text-gray-800 truncate">{conv.title}</div>
              <div className="text-xs text-gray-400">{new Date(conv.updatedAt).toLocaleString()}</div>
            </button>
          ))}
        </div>
      )}

      {/* 消息列表 */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto px-3 py-3 space-y-3 scroll-area">
        {messages.length === 0 && !streaming && (
          <div className="text-center text-gray-400 mt-16">
            <div className="text-3xl mb-2">✍️</div>
            <p className="text-sm">选择小说后输入大纲开始创作</p>
            <p className="text-xs mt-1 text-gray-300">AI 会生成章节并自动保存</p>
          </div>
        )}

        {messages.map((msg, i) => <MessageBubble key={i} msg={msg} />)}

        {streaming && (
          <div className="space-y-2">
            {streamingReasoning && (
              <details className="text-xs text-gray-400 bg-gray-100 rounded-lg p-2" open>
                <summary className="cursor-pointer">思考过程</summary>
                <div className="mt-1 whitespace-pre-wrap italic">{streamingReasoning}</div>
              </details>
            )}
            {streamingTools.map((t, i) => (
              <div key={i} className="text-xs bg-blue-50 rounded-lg p-2 border border-blue-100">
                <div className="text-blue-600 font-medium">🔧 {t.name}</div>
                <div className="text-gray-500 mt-0.5">参数：{JSON.stringify(t.args).slice(0, 100)}</div>
                {t.result && <div className="text-gray-400 mt-0.5 truncate">结果：{t.result.slice(0, 80)}...</div>}
              </div>
            ))}
            {streamingContent && (
              <MessageBubble msg={{ role: 'assistant', content: streamingContent }} />
            )}
            {!streamingContent && streamingTools.length === 0 && !streamingReasoning && (
              <div className="text-center text-gray-400 text-sm py-2">AI 思考中...</div>
            )}
          </div>
        )}

        {error && <div className="text-center text-red-500 text-sm bg-red-50 rounded-lg p-2">{error}</div>}
      </div>

      {/* 输入区 */}
      <div className="bg-white border-t border-gray-200 px-3 py-2 flex-shrink-0">
        <div className="flex items-center gap-2 mb-1.5">
          <span className="text-xs px-2 py-0.5 rounded-full bg-primary text-white">🌐 联网</span>
          <span className="text-xs px-2 py-0.5 rounded-full bg-primary text-white">💡 灵感</span>
          <span className="text-xs text-gray-300">创作模式</span>
        </div>
        <div className="flex items-end gap-2">
          <textarea
            value={input}
            onChange={e => setInput(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleSend() } }}
            placeholder={selectedNovelId ? '输入章节大纲或创作指令...' : '请先选择小说'}
            rows={1}
            disabled={streaming || !selectedNovelId}
            className="flex-1 px-3 py-2 border border-gray-300 rounded-lg resize-none text-base max-h-24 focus:outline-none focus:border-primary disabled:bg-gray-50"
            style={{ minHeight: '40px' }}
          />
          {streaming ? (
            <button onClick={handleStop} className="px-4 py-2 bg-red-500 text-white rounded-lg text-sm font-medium flex-shrink-0">停止</button>
          ) : (
            <button onClick={handleSend} disabled={!input.trim() || !selectedNovelId}
              className="px-4 py-2 bg-primary text-white rounded-lg text-sm font-medium disabled:opacity-50 flex-shrink-0">发送</button>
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
      <div className={`max-w-[90%] ${isUser ? 'bg-primary text-white' : 'bg-white text-gray-800'} rounded-2xl px-3.5 py-2 shadow-sm`}>
        {msg.reasoning && (
          <div className="mb-1.5">
            <button onClick={() => setShowReasoning(!showReasoning)}
              className={`text-xs ${isUser ? 'text-white/70' : 'text-gray-400'} underline`}>
              {showReasoning ? '收起思考' : '展开思考'}
            </button>
            {showReasoning && (
              <div className={`mt-1 text-xs whitespace-pre-wrap italic ${isUser ? 'text-white/80' : 'text-gray-500'}`}>{msg.reasoning}</div>
            )}
          </div>
        )}
        {msg.toolCalls && msg.toolCalls.length > 0 && (
          <div className="mb-1.5 space-y-1">
            {msg.toolCalls.map((t, i) => (
              <div key={i} className={`text-xs rounded p-1.5 ${isUser ? 'bg-white/10' : 'bg-blue-50'}`}>
                <div className={isUser ? 'text-white/80' : 'text-blue-600'}>🔧 {t.name}</div>
                {t.result && <div className={`mt-0.5 truncate ${isUser ? 'text-white/60' : 'text-gray-400'}`}>→ {t.result.slice(0, 60)}</div>}
              </div>
            ))}
          </div>
        )}
        <div className="text-[15px] leading-relaxed whitespace-pre-wrap break-words">{msg.content}</div>
      </div>
    </div>
  )
}
