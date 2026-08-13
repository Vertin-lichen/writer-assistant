import { useState, useRef, useEffect } from 'react'
import { streamSSE } from '../api/sse'
import type { SSEEvent } from '../types'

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
  const abortRef = useRef<AbortController | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)

  // 自动滚动到底部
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

    // 添加用户消息
    setMessages(prev => [...prev, { role: 'user', content: text }])

    const controller = new AbortController()
    abortRef.current = controller

    let fullContent = ''
    let fullReasoning = ''

    await streamSSE('/api/chat', { text }, {
      onChunk: (event: SSEEvent) => {
        if (event.type === 'chat_chunk' && event.data.content) {
          fullContent += event.data.content as string
          setStreamingContent(fullContent)
        }
        if (event.type === 'reasoning_chunk' && event.data.content) {
          fullReasoning += event.data.content as string
          setStreamingReasoning(fullReasoning)
        }
      },
      onError: (err: Error) => {
        setError(err.message)
      },
      onDone: () => {
        // 把 AI 回复添加到消息列表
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
      {/* 消息列表 */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto px-3 py-3 space-y-3 scroll-area">
        {messages.length === 0 && !streaming && (
          <div className="text-center text-gray-400 mt-20">
            <div className="text-3xl mb-2">💬</div>
            <p className="text-sm">输入消息开始对话</p>
          </div>
        )}

        {messages.map((msg, i) => (
          <MessageBubble key={i} msg={msg} />
        ))}

        {/* 流式中的临时消息 */}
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
          <div className="text-center text-red-500 text-sm bg-red-50 rounded-lg p-2">
            {error}
          </div>
        )}
      </div>

      {/* 输入区 */}
      <div className="bg-white border-t border-gray-200 px-3 py-2 flex items-end gap-2 flex-shrink-0">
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
          <button
            onClick={handleStop}
            className="px-4 py-2 bg-red-500 text-white rounded-lg text-sm font-medium flex-shrink-0"
          >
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
        <div className="text-[15px] leading-relaxed whitespace-pre-wrap break-words">
          {msg.content}
        </div>
      </div>
    </div>
  )
}
