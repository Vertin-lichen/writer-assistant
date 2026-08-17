import { useState, useEffect, useCallback, useRef } from 'react'
import type { Conversation, Message, UploadedDocument, AppSettings, MessageMetrics, AgentRequestMessage, ToolCall } from '@/types'
import { streamChat } from '@/lib/api'
import { SEARCH_TOOLS, SEARCH_GUIDE_PROMPT, createBudgetGuard, executeSearchTool } from '@/lib/agent/searchTools'

// 对话模式工具循环上限（仅检索工具，远小于创作模式 10 轮）
const MAX_CHAT_TOOL_ROUNDS = 4

export function useChat(settings: AppSettings | null, currentWorkspaceId?: string) {
  const [conversations, setConversations] = useState<Conversation[]>([])
  const [currentConversation, setCurrentConversation] = useState<Conversation | null>(null)
  const [messages, setMessages] = useState<Message[]>([])
  const [documents, setDocuments] = useState<UploadedDocument[]>([])
  const [streaming, setStreaming] = useState(false)
  const [streamingContent, setStreamingContent] = useState('')
  const [streamingReasoning, setStreamingReasoning] = useState('')
  const [showReasoning, setShowReasoning] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // 流式过程中的实时速度
  const [streamingMetrics, setStreamingMetrics] = useState<MessageMetrics | null>(null)
  const abortRef = useRef<AbortController | null>(null)

  // 当前工作区（显式传入优先；变更时自动刷新对话列表）
  const wsId = currentWorkspaceId || settings?.currentWorkspaceId || 'ws_default'

  // 加载对话列表（按当前工作区过滤）
  const loadConversations = useCallback(async () => {
    const convs = await window.api.conversations.list(wsId)
    setConversations(convs)
  }, [wsId])

  useEffect(() => {
    loadConversations()
  }, [loadConversations])

  // 选择对话
  const selectConversation = useCallback(async (conv: Conversation) => {
    setCurrentConversation(conv)
    const msgs = await window.api.messages.list(conv.id)
    setMessages(msgs)
    const docs = await window.api.documents.list(conv.id)
    setDocuments(docs)
  }, [])

  // 新建对话
  const createConversation = useCallback(async () => {
    const conv = await window.api.conversations.create()
    setConversations((prev) => [conv, ...prev])
    setCurrentConversation(conv)
    setMessages([])
    setDocuments([])
    return conv
  }, [])

  // 删除对话
  const deleteConversation = useCallback(async (id: string) => {
    await window.api.conversations.delete(id)
    setConversations((prev) => prev.filter((c) => c.id !== id))
    if (currentConversation?.id === id) {
      setCurrentConversation(null)
      setMessages([])
      setDocuments([])
    }
  }, [currentConversation])

  // 上传文件
  const uploadFile = useCallback(async () => {
    if (!currentConversation) return
    const filePath = await window.api.dialog.openFile()
    if (!filePath) return

    const result = await window.api.documents.parseFile(filePath)
    if (!result.success) {
      setError(result.error || '文件解析失败')
      return
    }

    const doc = await window.api.documents.add({
      conversationId: currentConversation.id,
      fileName: result.fileName!,
      fileSize: result.fileSize!,
      content: result.content!,
    })
    setDocuments((prev) => [...prev, doc])
  }, [currentConversation])

  // 删除文档
  const deleteDocument = useCallback(async (id: string) => {
    await window.api.documents.delete(id)
    setDocuments((prev) => prev.filter((d) => d.id !== id))
  }, [])

  // 发送消息
  // searchEnabled: 单条消息快关（来自输入栏 Globe 按钮），需配合全局 searchEnabled + 已配 Key 才生效
  const sendMessage = useCallback(async (text: string, opts?: { searchEnabled?: boolean }) => {
    if (!settings || !currentConversation || !text.trim() || streaming) return

    setError(null)
    setStreamingMetrics(null)

    // 如果是第一条消息，用消息内容更新对话标题
    if (messages.length === 0) {
      const title = text.slice(0, 30) + (text.length > 30 ? '...' : '')
      await window.api.conversations.updateTitle(currentConversation.id, title)
      setCurrentConversation({ ...currentConversation, title })
      setConversations((prev) =>
        prev.map((c) => (c.id === currentConversation.id ? { ...c, title } : c)),
      )
    }

    // 添加用户消息
    const userMsg = await window.api.messages.add({
      conversationId: currentConversation.id,
      role: 'user',
      content: text,
    })
    setMessages((prev) => [...prev, userMsg])

    // 构建请求消息（只取 role 和 content）
    const requestMessages = [...messages, userMsg].map((m) => ({
      role: m.role as 'user' | 'assistant' | 'system',
      content: m.content,
    }))

    // 文档上下文
    const docContext = documents.length > 0
      ? documents.map((d) => `【文件: ${d.fileName}】\n${d.content}`).join('\n\n---\n\n')
      : undefined

    // 联网检索：全局开关 + 单条快关 + 已配置 Key 才启用
    const useSearch = !!(opts?.searchEnabled && settings.searchEnabled && settings.baiduSearchApiKey)

    // 流式请求
    setStreaming(true)
    setStreamingContent('')
    setStreamingReasoning('')
    setShowReasoning(settings.responseMode !== 'fast')

    const controller = new AbortController()
    abortRef.current = controller

    let fullContent = ''
    let fullReasoning = ''
    const startTime = Date.now()
    let lastUsage: { promptTokens?: number; completionTokens?: number; totalTokens?: number; reasoningTokens?: number } | undefined
    let firstTokenMs: number | null = null

    // 用于实时计算速度：累计 completion tokens
    let accumCompletionTokens = 0
    // 字符数估算的 tokens（usage 通常只在流末尾才返回，中段需用字符数估算）
    let estimatedCompletionTokens = 0
    let lastSpeedCheck = startTime
    let lastSpeedTokens = 0

    try {
      if (useSearch) {
        // ===== 联网检索工具循环（多轮） =====
        const guard = createBudgetGuard(settings)
        // 工具循环需要完整 AgentRequestMessage 结构（含 tool_calls / tool_call_id）
        const loopMessages: AgentRequestMessage[] = requestMessages.map((m) => ({
          role: m.role,
          content: m.content,
        }))

        for (let round = 0; round <= MAX_CHAT_TOOL_ROUNDS; round++) {
          const isLastRound = round === MAX_CHAT_TOOL_ROUNDS
          let roundContent = ''
          let roundReasoning = ''
          let toolCalls: ToolCall[] = []

          // 首轮把检索规范拼进 systemPrompt（通过 documentContext 之外的 system 通道）
          // streamChat 的 systemPrompt 优先级高于 documentContext
          const sysPrompt = settings.systemPrompt + SEARCH_GUIDE_PROMPT

          for await (const chunk of streamChat(settings, loopMessages, {
            systemPrompt: sysPrompt,
            documentContext: docContext,
            tools: SEARCH_TOOLS,
            toolChoice: isLastRound ? 'none' : 'auto',
            signal: controller.signal,
          })) {
            if (chunk.content) {
              roundContent += chunk.content
              fullContent = roundContent
              setStreamingContent(fullContent)
              if (firstTokenMs === null) firstTokenMs = Date.now() - startTime
              estimatedCompletionTokens = Math.max(estimatedCompletionTokens, Math.round(fullContent.length * 0.6))
            }
            if (chunk.reasoningContent) {
              roundReasoning += chunk.reasoningContent
              fullReasoning = roundReasoning
              setStreamingReasoning(fullReasoning)
              if (firstTokenMs === null) firstTokenMs = Date.now() - startTime
            }
            if (chunk.toolCalls && chunk.toolCalls.length > 0) {
              toolCalls = chunk.toolCalls
            }
            if (chunk.firstTokenMs && firstTokenMs === null) {
              firstTokenMs = chunk.firstTokenMs
            }
            if (chunk.usage) {
              lastUsage = chunk.usage
              if (chunk.usage.completionTokens) {
                accumCompletionTokens = chunk.usage.completionTokens
              }
            }
            const displayTokens = Math.max(accumCompletionTokens, estimatedCompletionTokens)
            const now = Date.now()
            const elapsed = (now - lastSpeedCheck) / 1000
            if (elapsed >= 0.5 && displayTokens > 0) {
              const tokenDelta = displayTokens - lastSpeedTokens
              const tps = elapsed > 0 ? tokenDelta / elapsed : 0
              setStreamingMetrics({
                completionTokens: displayTokens,
                promptTokens: lastUsage?.promptTokens || 0,
                totalTokens: lastUsage?.totalTokens || displayTokens,
                reasoningTokens: lastUsage?.reasoningTokens,
                durationMs: now - startTime,
                tokensPerSecond: Math.round(tps * 10) / 10,
                model: settings.model || 'deepseek-ai/DeepSeek-V4-Flash',
                firstTokenMs: firstTokenMs ?? undefined,
              })
              lastSpeedCheck = now
              lastSpeedTokens = displayTokens
            }
          }

          // 无工具调用 → 收束
          if (toolCalls.length === 0) {
            break
          }

          // 推入 assistant（含 tool_calls），再逐个执行检索工具
          loopMessages.push({
            role: 'assistant',
            content: roundContent || null,
            tool_calls: toolCalls,
            reasoning_content: roundReasoning || undefined,
          } as AgentRequestMessage)

          for (const call of toolCalls) {
            const result = await executeSearchTool(call, settings, guard)
            loopMessages.push({
              role: 'tool',
              tool_call_id: call.id,
              content: result,
            } as AgentRequestMessage)
          }

          // 工具结果回填后清空本轮 content，下一轮重新生成
          roundContent = ''
          fullContent = ''
        }
      } else {
        // ===== 原直连流式（无检索） =====
        for await (const chunk of streamChat(settings, requestMessages, { documentContext: docContext, signal: controller.signal })) {
          if (chunk.content) {
            fullContent += chunk.content
            setStreamingContent(fullContent)
            if (firstTokenMs === null) firstTokenMs = Date.now() - startTime
            // 用字符数估算累计 tokens（CJK 0.6 近似；与英文混合时偏保守）
            estimatedCompletionTokens = Math.max(estimatedCompletionTokens, Math.round(fullContent.length * 0.6))
          }
          if (chunk.reasoningContent) {
            fullReasoning += chunk.reasoningContent
            setStreamingReasoning(fullReasoning)
            if (firstTokenMs === null) firstTokenMs = Date.now() - startTime
          }
          if (chunk.firstTokenMs && firstTokenMs === null) {
            firstTokenMs = chunk.firstTokenMs
          }

          // 优先采用 API 返回的真实 usage；中段无 usage 时用估算值
          if (chunk.usage) {
            lastUsage = chunk.usage
            if (chunk.usage.completionTokens) {
              accumCompletionTokens = chunk.usage.completionTokens
            }
          }
          const displayTokens = Math.max(accumCompletionTokens, estimatedCompletionTokens)

          // 实时速度计算（每 0.5 秒更新一次）
          const now = Date.now()
          const elapsed = (now - lastSpeedCheck) / 1000
          if (elapsed >= 0.5 && displayTokens > 0) {
            const tokenDelta = displayTokens - lastSpeedTokens
            const tps = elapsed > 0 ? tokenDelta / elapsed : 0
            setStreamingMetrics({
              completionTokens: displayTokens,
              promptTokens: lastUsage?.promptTokens || 0,
              totalTokens: lastUsage?.totalTokens || displayTokens,
              durationMs: now - startTime,
              tokensPerSecond: Math.round(tps * 10) / 10,
              model: settings.model || 'deepseek-ai/DeepSeek-V4-Flash',
              firstTokenMs: firstTokenMs ?? undefined,
            })
            lastSpeedCheck = now
            lastSpeedTokens = displayTokens
          }
        }
      }

      // 最终性能指标
      const endTime = Date.now()
      const durationMs = endTime - startTime

      // 优先用 API 真实 usage；缺失时用字符估算
      const finalCompletionTokens = accumCompletionTokens > 0
        ? accumCompletionTokens
        : estimatedCompletionTokens

      const finalMetrics: MessageMetrics = {
        completionTokens: finalCompletionTokens,
        promptTokens: lastUsage?.promptTokens || 0,
        totalTokens: lastUsage?.totalTokens || finalCompletionTokens,
        reasoningTokens: lastUsage?.reasoningTokens,
        durationMs,
        tokensPerSecond: durationMs > 0 ? Math.round((finalCompletionTokens / (durationMs / 1000)) * 10) / 10 : 0,
        model: settings.model || 'deepseek-ai/DeepSeek-V4-Flash',
        firstTokenMs: firstTokenMs ?? undefined,
      }

      // 保存助手消息
      const assistantMsg = await window.api.messages.add({
        conversationId: currentConversation.id,
        role: 'assistant',
        content: fullContent,
        reasoningContent: fullReasoning || undefined,
        metrics: finalMetrics,
      })
      setMessages((prev) => [...prev, assistantMsg])
      setStreamingMetrics(finalMetrics)
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        // 用户取消，保存已生成的内容
        if (fullContent) {
          const endTime = Date.now()
          const durationMs = endTime - startTime
          const abortCompletionTokens = accumCompletionTokens > 0
            ? accumCompletionTokens
            : estimatedCompletionTokens
          const metrics: MessageMetrics = {
            completionTokens: abortCompletionTokens,
            promptTokens: lastUsage?.promptTokens || 0,
            totalTokens: lastUsage?.totalTokens || abortCompletionTokens,
            reasoningTokens: lastUsage?.reasoningTokens,
            durationMs,
            tokensPerSecond: durationMs > 0 ? Math.round((abortCompletionTokens / (durationMs / 1000)) * 10) / 10 : 0,
            model: settings.model || 'deepseek-ai/DeepSeek-V4-Flash',
            firstTokenMs: firstTokenMs ?? undefined,
          }
          const assistantMsg = await window.api.messages.add({
            conversationId: currentConversation.id,
            role: 'assistant',
            content: fullContent + '\n\n[已停止生成]',
            reasoningContent: fullReasoning || undefined,
            metrics,
          })
          setMessages((prev) => [...prev, assistantMsg])
        }
      } else {
        setError(err instanceof Error ? err.message : '发送失败')
      }
    } finally {
      setStreaming(false)
      setStreamingContent('')
      setStreamingReasoning('')
      abortRef.current = null
    }
  }, [settings, currentConversation, messages, documents, streaming])

  // 停止生成
  const stopStreaming = useCallback(() => {
    abortRef.current?.abort()
  }, [])

  return {
    conversations,
    currentConversation,
    messages,
    documents,
    streaming,
    streamingContent,
    streamingReasoning,
    showReasoning,
    error,
    streamingMetrics,
    selectConversation,
    createConversation,
    deleteConversation,
    sendMessage,
    stopStreaming,
    uploadFile,
    deleteDocument,
    setError,
  }
}
