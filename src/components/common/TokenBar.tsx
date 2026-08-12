import { useState, useEffect } from 'react'
import { AlertTriangle, CheckCircle } from 'lucide-react'
import { countTokens, countMessagesTokens, estimateApprox, type TokenBreakdown } from '@/lib/agent/tokens'

interface Props {
  /** 已固定上下文（system prompt + 卡片 + 历史消息）的 token 数 */
  fixedTokens?: number
  /** 固定上下文文本（如创作区 systemPrompt：小说引用/卡片/卷总结等），精确计入 */
  fixedText?: string
  /** 用户当前输入文本 */
  inputText: string
  /** 模型最大上下文 */
  maxContext: number
  /** 完整消息列表（用于实时累加） */
  messages?: { role: string; content: string | null; reasoning_content?: string }[]
  /** 工具定义 schema（用于计入 tools token，与 API prompt 对齐） */
  tools?: unknown[]
  /** 是否实时精确计算（默认 true，关闭则用近似估算） */
  precise?: boolean
  onWarn?: (used: number, total: number) => void
}

export function TokenBar({ fixedTokens = 0, fixedText, inputText, maxContext, messages, tools, precise = true, onWarn }: Props) {
  const [inputTokens, setInputTokens] = useState(0)
  const [fixedTextTokens, setFixedTextTokens] = useState(0)
  const [toolsTokens, setToolsTokens] = useState(0)
  const [msgBreakdown, setMsgBreakdown] = useState<TokenBreakdown>({ input: 0, reasoning: 0, output: 0, total: 0 })

  // 固定上下文文本（systemPrompt）防抖计数
  useEffect(() => {
    if (!fixedText) {
      setFixedTextTokens(0)
      return
    }
    const t = setTimeout(async () => {
      if (precise) {
        setFixedTextTokens(await countTokens(fixedText))
      } else {
        setFixedTextTokens(estimateApprox(fixedText))
      }
    }, 400)
    return () => clearTimeout(t)
  }, [fixedText, precise])

  // 工具 schema token 计数（与 API prompt_tokens 对齐：tools JSON 计入 input）
  useEffect(() => {
    if (!tools || tools.length === 0) {
      setToolsTokens(0)
      return
    }
    const t = setTimeout(async () => {
      const json = JSON.stringify(tools)
      if (precise) {
        setToolsTokens(await countTokens(json))
      } else {
        setToolsTokens(estimateApprox(json))
      }
    }, 400)
    return () => clearTimeout(t)
  }, [tools, precise])

  // 输入文本防抖
  useEffect(() => {
    if (!inputText) {
      setInputTokens(0)
      return
    }
    const t = setTimeout(async () => {
      if (precise) {
        setInputTokens(await countTokens(inputText))
      } else {
        setInputTokens(estimateApprox(inputText))
      }
    }, 300)
    return () => clearTimeout(t)
  }, [inputText, precise])

  // 消息列表累加
  useEffect(() => {
    if (!messages || messages.length === 0) {
      setMsgBreakdown({ input: 0, reasoning: 0, output: 0, total: 0 })
      return
    }
    let cancelled = false
    const t = setTimeout(async () => {
      if (!precise) {
        const total = messages.reduce((s, m) => s + estimateApprox(m.content || ''), 0)
        if (!cancelled) setMsgBreakdown({ input: total, reasoning: 0, output: 0, total })
        return
      }
      try {
        const breakdown = await countMessagesTokens(messages as never)
        if (!cancelled) setMsgBreakdown(breakdown)
      } catch {
        const total = messages.reduce((s, m) => s + estimateApprox(m.content || ''), 0)
        if (!cancelled) setMsgBreakdown({ input: total, reasoning: 0, output: 0, total })
      }
    }, 500)
    return () => {
      cancelled = true
      clearTimeout(t)
    }
  }, [messages, precise])

  const used = fixedTokens + fixedTextTokens + toolsTokens + msgBreakdown.total + inputTokens
  const percent = Math.min(100, (used / maxContext) * 100)
  const remaining = Math.max(0, maxContext - used)

  const color = percent < 50 ? 'bg-green-500' : percent < 80 ? 'bg-yellow-500' : 'bg-red-500'
  const warn = percent >= 70

  useEffect(() => {
    if (warn && onWarn) onWarn(used, maxContext)
  }, [warn, used, maxContext, onWarn])

  return (
    <div
      className="flex items-center gap-2 text-xs text-muted-foreground"
      title={`固定上下文: ${fixedTextTokens.toLocaleString()} / 工具: ${toolsTokens.toLocaleString()} / 输入: ${msgBreakdown.input} / 思考: ${msgBreakdown.reasoning} / 输出: ${msgBreakdown.output} / 剩余: ${remaining.toLocaleString()}`}
    >
      {warn ? <AlertTriangle size={12} className="text-yellow-500" /> : <CheckCircle size={12} className="text-green-500" />}
      <span className={warn ? 'text-yellow-600' : ''}>
        {used.toLocaleString()} / {maxContext.toLocaleString()}
        {inputTokens > 0 && <span className="opacity-60"> (+{inputTokens})</span>}
      </span>
      <div className="h-1.5 w-24 overflow-hidden rounded-full bg-secondary">
        <div className={`h-full transition-all ${color}`} style={{ width: `${percent}%` }} />
      </div>
      <span className="opacity-60">{percent.toFixed(0)}%</span>
    </div>
  )
}
