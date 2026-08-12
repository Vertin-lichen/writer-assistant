import { useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { ChevronDown, ChevronRight, Brain, User, Bot, Gauge, Clock, Coins } from 'lucide-react'
import type { Message, MessageMetrics } from '@/types'
import { cn } from '@/lib/utils'

interface Props {
  message: Message
  isStreaming?: boolean
  streamingContent?: string
  streamingReasoning?: string
  showReasoning?: boolean
  streamingMetrics?: MessageMetrics | null
}

function MetricsBar({ metrics }: { metrics: MessageMetrics }) {
  const duration = metrics.durationMs < 1000
    ? `${metrics.durationMs}ms`
    : `${(metrics.durationMs / 1000).toFixed(1)}s`

  return (
    <div className="flex flex-wrap items-center gap-3 mt-1.5 px-1 text-[11px] text-muted-foreground">
      <span className="flex items-center gap-0.5" title="模型">
        <Bot size={11} /> {metrics.model}
      </span>
      <span className="flex items-center gap-0.5" title="输出速度">
        <Gauge size={11} /> {metrics.tokensPerSecond} tok/s
      </span>
      <span className="flex items-center gap-0.5" title="耗时">
        <Clock size={11} /> {duration}
      </span>
      <span className="flex items-center gap-0.5" title="Token 用量（输出 / 提示 / 总，思考含在输出中）">
        <Coins size={11} /> {metrics.completionTokens}{metrics.reasoningTokens ? `（思考 ${metrics.reasoningTokens}）` : ''}{metrics.promptTokens > 0 ? ` / ${metrics.totalTokens}` : ''}
      </span>
    </div>
  )
}

export function MessageBubble({ message, isStreaming, streamingContent, streamingReasoning, showReasoning, streamingMetrics }: Props) {
  const [reasoningExpanded, setReasoningExpanded] = useState(false)
  const isUser = message.role === 'user'

  // 流式状态
  const content = isStreaming ? (streamingContent || '') : message.content
  const reasoning = isStreaming ? (streamingReasoning || '') : (message.reasoningContent || '')
  const hasReasoning = !!reasoning
  const metrics = isStreaming ? streamingMetrics : message.metrics

  return (
    <div className={cn('flex gap-3 px-4 py-4', isUser ? 'flex-row-reverse' : 'flex-row')}>
      {/* 头像 */}
      <div
        className={cn(
          'flex h-8 w-8 shrink-0 items-center justify-center rounded-full',
          isUser ? 'bg-primary text-primary-foreground' : 'bg-secondary text-secondary-foreground',
        )}
      >
        {isUser ? <User size={16} /> : <Bot size={16} />}
      </div>

      {/* 消息内容 */}
      <div className={cn('flex-1 space-y-2', isUser ? 'max-w-[80%]' : 'max-w-[80%]')}>
        {/* 思考过程 */}
        {hasReasoning && (showReasoning || !isStreaming) && (
          <div className="rounded-md border border-border bg-secondary/50">
            <button
              onClick={() => setReasoningExpanded(!reasoningExpanded)}
              className="flex w-full items-center gap-2 px-3 py-2 text-xs text-muted-foreground hover:text-foreground transition-colors"
            >
              <Brain size={14} />
              <span>思考过程</span>
              {reasoningExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            </button>
            {reasoningExpanded && (
              <div className="border-t border-border px-3 py-2 text-xs text-muted-foreground whitespace-pre-wrap max-h-96 overflow-y-auto">
                {reasoning}
              </div>
            )}
          </div>
        )}

        {/* 正文 */}
        <div
          className={cn(
            'rounded-lg px-4 py-3 text-sm',
            isUser
              ? 'bg-primary text-primary-foreground'
              : 'bg-secondary text-secondary-foreground',
          )}
        >
          {isUser ? (
            <div className="whitespace-pre-wrap">{content}</div>
          ) : (
            <div className="markdown-body">
              <ReactMarkdown remarkPlugins={[remarkGfm]}>
                {content || (isStreaming ? '思考中...' : '')}
              </ReactMarkdown>
            </div>
          )}
          {isStreaming && (
            <span className="inline-block h-3 w-1 animate-pulse bg-current align-middle ml-0.5" />
          )}
        </div>

        {/* 性能指标 */}
        {metrics && !isUser && (
          <MetricsBar metrics={metrics} />
        )}
      </div>
    </div>
  )
}
