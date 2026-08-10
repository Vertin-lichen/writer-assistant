import { useRef, useEffect, useState } from 'react'
import { MessageSquare, AlertCircle, Zap, Brain, Gauge } from 'lucide-react'
import type { Conversation, Message, UploadedDocument, AppSettings, MessageMetrics } from '@/types'
import { resolveActiveProfile } from '@/types'
import { ConversationSidebar } from './ConversationSidebar'
import { MessageBubble } from './MessageBubble'
import { InputBar } from './InputBar'
import { TokenBar } from '../common/TokenBar'
import { SEARCH_TOOLS, SEARCH_GUIDE_PROMPT } from '@/lib/agent/searchTools'

interface Props {
  settings: AppSettings | null
  conversations: Conversation[]
  currentConversation: Conversation | null
  messages: Message[]
  documents: UploadedDocument[]
  streaming: boolean
  streamingContent: string
  streamingReasoning: string
  showReasoning: boolean
  error: string | null
  streamingMetrics: MessageMetrics | null
  onSelectConversation: (conv: Conversation) => void
  onCreateConversation: () => void
  onDeleteConversation: (id: string) => void
  onSendMessage: (text: string, opts?: { searchEnabled?: boolean }) => void
  onStopStreaming: () => void
  onUploadFile: () => void
  onDeleteDocument: (id: string) => void
  onOpenSettings: () => void
  onDismissError: () => void
}

export function ChatView(props: Props) {
  const scrollRef = useRef<HTMLDivElement>(null)
  // 受控输入状态（TokenBar 统计当前输入用）
  const [inputText, setInputText] = useState('')
  // 联网检索单条快关（独立于全局开关，全局关时按钮禁用）
  const [searchOn, setSearchOn] = useState(false)

  // 全局检索可用性：全局开关开 + 已配 Key
  const searchAvailable = !!(props.settings?.searchEnabled && props.settings?.baiduSearchApiKey)

  // 自动滚动到底部
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight
    }
  }, [props.messages, props.streamingContent, props.streamingReasoning])

  const noApiKey = !props.settings?.apiKey

  // TokenBar 数据：systemPrompt + 上传文档为固定上下文，历史消息逐条统计
  const tokenMessages = props.messages.map((m) => ({
    role: m.role,
    content: m.content,
    reasoning_content: m.reasoningContent,
  }))
  const docContext = props.documents.length > 0
    ? props.documents.map((d) => `【文件: ${d.fileName}】\n${d.content}`).join('\n\n---\n\n')
    : ''
  const fixedSystemText = props.settings
    ? `${props.settings.systemPrompt}${docContext ? `\n\n以下是用户提供的参考文档内容：\n${docContext}` : ''}${searchOn && searchAvailable ? SEARCH_GUIDE_PROMPT : ''}`
    : ''

  return (
    <div className="flex h-full">
      <ConversationSidebar
        conversations={props.conversations}
        currentId={props.currentConversation?.id || null}
        onSelect={props.onSelectConversation}
        onCreate={props.onCreateConversation}
        onDelete={props.onDeleteConversation}
        onOpenSettings={props.onOpenSettings}
      />

      <div className="flex flex-1 flex-col">
        {/* 顶部栏 */}
        {props.currentConversation && (
          <div className="flex items-center justify-between border-b border-border px-4 py-2.5">
            <span className="truncate text-sm font-medium">{props.currentConversation.title}</span>
            <div className="flex items-center gap-3 text-xs text-muted-foreground">
              {/* 当前方案与模型 */}
              {props.settings && (() => {
                const { profile, model } = resolveActiveProfile(props.settings)
                return profile && (
                  <span className="hidden items-center gap-0.5 text-[11px] opacity-70 md:flex">
                    {profile.name} · {model?.label || model?.id || '未选择模型'}
                  </span>
                )
              })()}
              {props.settings?.responseMode === 'fast' ? (
                <span className="flex items-center gap-0.5">
                  <Zap size={12} /> 快速模式
                </span>
              ) : (
                <span className="flex items-center gap-0.5">
                  <Brain size={12} /> {props.settings?.responseMode === 'think' ? '思考' : '深度思考'}
                  <span className="opacity-60">({props.settings?.reasoningEffort})</span>
                </span>
              )}
              {/* 流式速度指示器 */}
              {props.streaming && props.streamingMetrics && (
                <span className="flex items-center gap-0.5 text-primary">
                  <Gauge size={12} /> {props.streamingMetrics.tokensPerSecond} tok/s
                </span>
              )}
              {/* 上下文用量（固定上下文 + 历史消息 + 当前输入，精确计数） */}
              {props.settings && (
                <TokenBar
                  inputText={inputText}
                  messages={tokenMessages}
                  maxContext={resolveActiveProfile(props.settings).model?.maxContext ?? 1_000_000}
                  fixedText={fixedSystemText}
                  tools={searchOn && searchAvailable ? SEARCH_TOOLS : undefined}
                />
              )}
            </div>
          </div>
        )}

        {/* 错误提示 */}
        {props.error && (
          <div className="flex items-center gap-2 border-b border-destructive/30 bg-destructive/10 px-4 py-2 text-sm text-destructive">
            <AlertCircle size={14} />
            <span className="flex-1">{props.error}</span>
            <button onClick={props.onDismissError} className="text-xs hover:underline">
              关闭
            </button>
          </div>
        )}

        {/* 消息列表 */}
        <div ref={scrollRef} className="flex-1 overflow-y-auto">
          {!props.currentConversation ? (
            <div className="flex h-full flex-col items-center justify-center text-muted-foreground">
              <MessageSquare size={48} className="mb-4 opacity-30" />
              <p className="text-sm">选择一个对话或新建对话开始</p>
            </div>
          ) : props.messages.length === 0 && !props.streaming ? (
            <div className="flex h-full flex-col items-center justify-center text-muted-foreground">
              <MessageSquare size={48} className="mb-4 opacity-30" />
              <p className="text-sm">开始新的对话</p>
            </div>
          ) : (
            <div className="py-2">
              {props.messages.map((msg) => (
                <MessageBubble key={msg.id} message={msg} />
              ))}
              {/* 流式输出中的临时消息 */}
              {props.streaming && (
                <MessageBubble
                  message={{
                    id: 'streaming',
                    conversationId: props.currentConversation!.id,
                    role: 'assistant',
                    content: '',
                    timestamp: Date.now(),
                  }}
                  isStreaming
                  streamingContent={props.streamingContent}
                  streamingReasoning={props.streamingReasoning}
                  showReasoning={props.showReasoning}
                  streamingMetrics={props.streamingMetrics}
                />
              )}
            </div>
          )}
        </div>

        {/* 输入栏 */}
        <InputBar
          onSend={(text) => props.onSendMessage(text, { searchEnabled: searchOn && searchAvailable })}
          onStop={props.onStopStreaming}
          onUpload={props.onUploadFile}
          documents={props.documents}
          onDeleteDoc={props.onDeleteDocument}
          streaming={props.streaming}
          disabled={noApiKey}
          value={inputText}
          onChange={setInputText}
          searchOn={searchOn}
          onToggleSearch={() => setSearchOn((v) => !v)}
          searchAvailable={searchAvailable}
        />
      </div>
    </div>
  )
}
