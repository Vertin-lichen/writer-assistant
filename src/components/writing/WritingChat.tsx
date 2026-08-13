import { useState, useEffect, useRef, useCallback, useMemo } from 'react'
import {
  ArrowLeft, Send, BookOpen, Maximize2, X, Loader2,
  ChevronDown, ChevronRight, MessageSquare, Gauge,
  Plus, Trash2, Edit2, Check, Globe,
} from 'lucide-react'
import type {
  Novel,
  Workspace,
  AppSettings,
  WritingMessage,
  WritingChatData,
  NovelChapter,
  StoryCard,
  AgentRequestMessage,
  MessageMetrics,
  InspirationNoteMeta,
} from '@/types'
import { resolveActiveProfile } from '@/types'
import { Button } from '../common/Button'
import { TokenBar } from '../common/TokenBar'
import { runWritingLoop } from '@/lib/agent/writingLoop'
import { buildWritingSystemPrompt } from '@/lib/agent/writingPrompt'
import { INSPIRATION_TRIGGER_WORDS } from '@/lib/agent/defaultPrompts'
import { SEARCH_GUIDE_PROMPT, SEARCH_TOOLS } from '@/lib/agent/searchTools'
import { STORY_TOOLS } from '@/lib/agent/storyTools'
import { INSTRUCTION_TOOLS } from '@/lib/agent/instructionTools'

// ===== 成稿判定与标题提取（创作模式系统自动保存）=====
/** 自动保存最小正文长度（低于此判为讨论，不保存） */
const AUTO_SAVE_MIN_CHARS = 800
/** 章节标题特征：第N章/回/节 或 Markdown 一级/二级标题 */
const CHAPTER_HEADING_RE = /(?:第\s*\d+\s*[章回节]|^#{1,2}\s)/m

/** 从正文提取章节标题：优先「第N章《xxx》」，否则取首行非空行（清理 Markdown 标题标记） */
function extractChapterTitle(content: string): string {
  const heading = content.match(/第\s*\d+\s*[章回节]\s*《?(.+?)》?/)
  if (heading) {
    const t = heading[1].trim()
    if (t) return t.slice(0, 40)
  }
  const firstLine = (content.split('\n').map((s) => s.trim()).find(Boolean) || '')
    .replace(/^#{1,6}\s*/, '')
    .replace(/^[*-]\s*/, '')
    .slice(0, 40)
  return firstLine || ''
}

/** 是否应把该回复自动保存为章节 */
function shouldAutoSaveChapter(mode: 'writing' | 'instruction', content: string, userMessage: string): boolean {
  if (mode !== 'writing') return false
  const text = (content || '').trim()
  if (text.length < AUTO_SAVE_MIN_CHARS) return false
  const hasHeading = CHAPTER_HEADING_RE.test(text)
  // 讨论特征：命中讨论/灵感类词且无章节标题结构 → 判为讨论，不保存
  if (!hasHeading && /灵感|伏笔|聊聊|你觉得|怎么看|讨论|评价|分析|总结|想法|思路/.test(text)) return false
  // 用户消息是短提问（讨论引导）且内容无章节标题 → 不保存
  if (!hasHeading && /你(觉得|认为|怎么看|说|说说)/.test(userMessage) && text.length < 2000) return false
  return true
}

interface Props {
  workspace: Workspace
  novel: Novel
  settings: AppSettings
  onBack: () => void
}

export function WritingChat({ workspace, novel, settings, onBack }: Props) {
  const [sessions, setSessions] = useState<WritingChatData[]>([])
  const [currentSessionId, setCurrentSessionId] = useState<string | null>(null)
  const [messages, setMessages] = useState<WritingMessage[]>([])
  const [mode, setMode] = useState<'writing' | 'instruction'>('writing')
  const [input, setInput] = useState('')
  // 联网检索单条快关（独立于全局开关，全局关时按钮禁用）
  const [searchOn, setSearchOn] = useState(false)
  // 全局检索可用性：全局开关开 + 已配 Key
  const searchAvailable = !!(settings.searchEnabled && settings.baiduSearchApiKey)
  const [referencedItems, setReferencedItems] = useState<{
    chapters: number[]
    cards: string[]
    summaries: number[]
    inspirations: string[]
  }>({ chapters: [], cards: [], summaries: [], inspirations: [] })

  const [streaming, setStreaming] = useState(false)
  const [streamingContent, setStreamingContent] = useState('')
  const [streamingReasoning, setStreamingReasoning] = useState('')
  const [streamingMetrics, setStreamingMetrics] = useState<MessageMetrics | null>(null)
  // 最近一轮组装出的 systemPrompt（含小说引用/卡片/卷总结），供 TokenBar 精确计数
  const [currentSystemPrompt, setCurrentSystemPrompt] = useState('')
  const [error, setError] = useState('')

  // 右侧引用面板数据
  const [chapters, setChapters] = useState<NovelChapter[]>([])
  const [cards, setCards] = useState<StoryCard[]>([])
  const [inspirations, setInspirations] = useState<InspirationNoteMeta[]>([])

  // 预览模式（放大章节）
  const [previewChapter, setPreviewChapter] = useState<NovelChapter | null>(null)
  const [fontSize, setFontSize] = useState(16)

  // 会话重命名
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameValue, setRenameValue] = useState('')

  const abortRef = useRef<AbortController | null>(null)
  // 修复 reasoning 闭包陷阱：用 ref 同步最新值
  const streamingReasoningRef = useRef('')
  const streamingContentRef = useRef('')
  // 收集本轮工具调用（name/args/result），持久化到 WritingMessage，供下一轮 agentHistory 展开回传 API
  const collectedToolCallsRef = useRef<{ id: string; name: string; args: unknown; result: string }[]>([])

  // 加载会话列表 + 章节卡片
  const loadSessions = useCallback(async () => {
    const list = await window.api.sessions.listByNovel(novel.id)
    setSessions(list as WritingChatData[])
    return list as WritingChatData[]
  }, [novel.id])

  useEffect(() => {
    let mounted = true
    loadSessions().then(async (list) => {
      if (!mounted) return
      // 若无会话，自动创建一条写作会话；否则选最新的
      if (list.length === 0) {
        const s = await window.api.sessions.create({
          novelId: novel.id,
          workspaceId: workspace.id,
          title: '默认写作会话',
          type: 'writing',
        }) as WritingChatData
        if (!mounted) return
        setSessions([s])
        setCurrentSessionId(s.id)
        setMode('writing')
        setMessages([])
      } else {
        const latest = list[0]
        setCurrentSessionId(latest.id)
        setMode((latest.mode as 'writing' | 'instruction') || 'writing')
        setMessages(latest.messages || [])
        if (latest.referencedItems) {
          setReferencedItems(latest.referencedItems as typeof referencedItems)
        }
      }
    })

    Promise.all([
      window.api.chapters.getAll(novel.id),
      window.api.storyCards.list(workspace.id),
      window.api.inspirations.list(novel.id),
    ]).then(([ch, ca, insp]) => {
      if (!mounted) return
      setChapters(ch)
      setCards(ca)
      setInspirations(insp as InspirationNoteMeta[])
    })

    return () => { mounted = false }
  }, [novel.id, workspace.id, loadSessions])

  // 双端实时同步：创作会话变更（手机端 / 远程写入）触发桌面列表刷新
  useEffect(() => {
    const off = window.api.onSessionsChanged?.((changedNovelId) => {
      if (!changedNovelId || changedNovelId === novel.id) {
        if (!streaming) loadSessions()
      }
    })
    return () => off?.()
  }, [novel.id, loadSessions, streaming])

  // 自动保存（防抖 + 完整性校验）
  useEffect(() => {
    if (!currentSessionId) return
    // 过滤完全空的 assistant 消息（content 空 + 无 chapterId + 无 reasoning）
    const validMessages = messages.filter((m) =>
      m.role === 'user' ||
      (m.content && m.content.trim()) ||
      m.chapterId ||
      (m.reasoning && m.reasoning.trim()),
    )
    if (validMessages.length === 0 && !streaming) return
    const t = setTimeout(() => {
      window.api.sessions.save({
        id: currentSessionId,
        novelId: novel.id,
        workspaceId: workspace.id,
        messages: validMessages,
        mode,
        referencedItems,
        savedAt: Date.now(),
      } as WritingChatData)
    }, 1500)
    return () => clearTimeout(t)
  }, [messages, mode, referencedItems, novel.id, workspace.id, currentSessionId, streaming])

  // 切换会话
  const handleSwitchSession = useCallback(async (id: string) => {
    if (streaming) return
    const s = await window.api.sessions.load(id) as WritingChatData | null
    if (!s) return
    setCurrentSessionId(s.id)
    setMessages(s.messages || [])
    setMode((s.mode as 'writing' | 'instruction') || 'writing')
    if (s.referencedItems) {
      // 归一化：旧数据可能缺少 inspirations 字段
      setReferencedItems({
        chapters: s.referencedItems.chapters || [],
        cards: s.referencedItems.cards || [],
        summaries: s.referencedItems.summaries || [],
        inspirations: s.referencedItems.inspirations || [],
      })
    }
    setInput('')
    setError('')
  }, [streaming])

  // 新建会话
  const handleCreateSession = useCallback(async (type: 'writing' | 'instruction') => {
    if (streaming) return
    const s = await window.api.sessions.create({
      novelId: novel.id,
      workspaceId: workspace.id,
      title: type === 'writing' ? '新写作会话' : '新指令会话',
      type,
    }) as WritingChatData
    setSessions((prev) => [s, ...prev])
    setCurrentSessionId(s.id)
    setMode(type)
    setMessages([])
    setReferencedItems({ chapters: [], cards: [], summaries: [], inspirations: [] })
    setInput('')
    setError('')
  }, [streaming, novel.id, workspace.id])

  // 删除会话
  const handleDeleteSession = useCallback(async (id: string) => {
    if (streaming) return
    if (!confirm('确认删除该会话？此操作不可恢复。')) return
    await window.api.sessions.delete(id)
    const remaining = await loadSessions()
    if (currentSessionId === id) {
      if (remaining.length > 0) {
        await handleSwitchSession(remaining[0].id)
      } else {
        // 全删完后自动创建新会话
        await handleCreateSession('writing')
      }
    }
  }, [streaming, currentSessionId, loadSessions, handleSwitchSession, handleCreateSession])

  // 重命名会话
  const handleRenameSession = useCallback(async (id: string) => {
    if (!renameValue.trim()) {
      setRenamingId(null)
      return
    }
    await window.api.sessions.rename(id, renameValue.trim())
    setSessions((prev) => prev.map((s) => s.id === id ? { ...s, title: renameValue.trim() } : s))
    setRenamingId(null)
    setRenameValue('')
  }, [renameValue])

  // 切换模式（自动切到对应 type 最近会话）
  const handleSwitchMode = useCallback(async (next: 'writing' | 'instruction') => {
    if (streaming) return
    setMode(next)
    // 找该 type 下最近一条会话
    const target = sessions.find((s) => (s.type || 'writing') === next)
    if (target && target.id !== currentSessionId) {
      await handleSwitchSession(target.id)
    } else if (!target) {
      // 没有 type 对应会话，提示新建
      const yes = confirm(`当前没有${next === 'writing' ? '写作' : '指令'}会话，是否新建一条？`)
      if (yes) {
        await handleCreateSession(next)
      }
    }
  }, [streaming, sessions, currentSessionId, handleSwitchSession, handleCreateSession])

  // 发送消息
  const handleSend = useCallback(async () => {
    if (!input.trim() || streaming || !currentSessionId) return
    const userMsg: WritingMessage = {
      id: `msg_${Date.now()}`,
      role: 'user',
      kind: mode === 'writing' ? 'outline' : 'instruction_result',
      content: input.trim(),
      timestamp: Date.now(),
    }
    const newHistory = [...messages, userMsg]
    setMessages(newHistory)
    setInput('')
    setStreaming(true)
    setStreamingContent('')
    setStreamingReasoning('')
    streamingContentRef.current = ''
    streamingReasoningRef.current = ''
    collectedToolCallsRef.current = []
    setStreamingMetrics(null)
    setError('')

    const abort = new AbortController()
    abortRef.current = abort

    let finalMetrics: MessageMetrics | undefined

    // 灵感注入：自由访问模式始终注入全部；否则关键词触发时本轮附带全部
    const freeAccess = !!settings.inspirationFreeAccess
    const triggerHit = INSPIRATION_TRIGGER_WORDS.some((w) => userMsg.content.includes(w))
    const roundInspirationIds = (freeAccess || (triggerHit && inspirations.length > 0))
      ? Array.from(new Set([...(referencedItems.inspirations || []), ...inspirations.map((n) => n.id)]))
      : (referencedItems.inspirations || [])

    try {
      const [arcSummaries, chapterMetas] = await Promise.all([
        window.api.arcSummaries.list(novel.id),
        window.api.chapters.list(novel.id),
      ])
      const sysPrompt = await buildWritingSystemPrompt({
        novel,
        workspace,
        arcSummaries,
        chapters: chapterMetas,
        cards,
        mode,
        referencedItems: { ...referencedItems, inspirations: roundInspirationIds },
        readFullText: async (n) => {
          const all = await window.api.chapters.getAll(novel.id)
          return all.find((c) => c.chapterNumber === n)?.content ?? ''
        },
        readCard: (id) => cards.find((c) => c.id === id),
        readInspirations: async (ids) => {
          if (ids.length === 0) return []
          const all = await window.api.inspirations.search(workspace.id, '')
          return all
            .filter((n) => ids.includes(n.id))
            .map((n) => ({ id: n.id, title: n.title, tags: n.tags, content: n.content }))
        },
        settings,
      })
      setCurrentSystemPrompt(sysPrompt)

      // 构建 agentHistory：展开带 toolCalls 的 assistant 为 [assistant(tool_calls) + 各 tool 消息]，
      // 让下一轮 API 请求能看到上一轮的工具调用上下文（DeepSeek 工具协议要求 tool_calls 后紧跟 tool 消息）
      const agentHistory: AgentRequestMessage[] = []
      for (const m of newHistory) {
        if (m.role === 'user') {
          agentHistory.push({ role: 'user', content: m.content })
        } else if (m.role === 'assistant') {
          if (m.toolCalls && m.toolCalls.length > 0) {
            agentHistory.push({
              role: 'assistant',
              content: m.content,
              tool_calls: m.toolCalls.map((t) => ({
                id: t.id,
                type: 'function' as const,
                function: {
                  name: t.name,
                  arguments: typeof t.args === 'string' ? t.args : JSON.stringify(t.args ?? {}),
                },
              })),
              reasoning_content: m.reasoning,
            } as AgentRequestMessage)
            for (const t of m.toolCalls) {
              // tool 结果过长时截断，避免上下文膨胀（保留前 1500 字符）
              const r = t.result.length > 1500 ? t.result.slice(0, 1500) + '\n...（已截断）' : t.result
              agentHistory.push({ role: 'tool', tool_call_id: t.id, content: r } as AgentRequestMessage)
            }
          } else {
            agentHistory.push({
              role: 'assistant',
              content: m.content,
              reasoning_content: m.reasoning,
            } as AgentRequestMessage)
          }
        }
      }

      let chapterId: string | undefined
      let chapterTitle: string | undefined

      const result = await runWritingLoop(
        settings,
        sysPrompt,
        userMsg.content,
        workspace.id,
        novel.id,
        agentHistory,
        mode,
        {
          onContent: (c) => {
            streamingContentRef.current = c
            setStreamingContent(c)
          },
          onReasoning: (r) => {
            streamingReasoningRef.current = r
            setStreamingReasoning(r)
          },
          onToolCall: (name, args, callId) => {
            console.log('[writing] tool call:', name, args)
            collectedToolCallsRef.current.push({ id: callId, name, args, result: '' })
          },
          onToolResult: (name, result) => {
            // 回填到最近一条同名且 result 为空的记录（同轮内顺序执行，不会错配）
            const list = collectedToolCallsRef.current
            for (let i = list.length - 1; i >= 0; i--) {
              if (list[i].name === name && !list[i].result) {
                list[i].result = result
                break
              }
            }
          },
          onChapterCreated: (id, title) => {
            chapterId = id
            chapterTitle = title
          },
          onMetrics: (m) => setStreamingMetrics((prev) => ({ ...prev, ...m } as MessageMetrics)),
          onStreamEnd: (m) => {
            finalMetrics = m
            setStreamingMetrics(m)
          },
        },
        abort.signal,
        searchOn && searchAvailable,
      )

      // 用 ref 取最新的 reasoning，避免闭包陷阱
      const finalReasoning = streamingReasoningRef.current
      const finalContent = result || streamingContentRef.current

      // 系统自动保存：创作模式下 AI 输出的成稿正文，若未通过 add_chapter 入库则自动落库
      let savedChapterId: string | undefined
      let autoSaved = false
      if (mode === 'writing' && !chapterId && finalContent && shouldAutoSaveChapter(mode, finalContent, userMsg.content)) {
        try {
          const list = await window.api.chapters.list(novel.id)
          const title = extractChapterTitle(finalContent) || `第${list.length + 1}章`
          const meta = await window.api.chapters.add(novel.id, title, finalContent)
          savedChapterId = meta.id
          autoSaved = true
          chapterId = meta.id
          chapterTitle = title
        } catch (e) {
          console.error('[writing] 自动保存失败:', e)
        }
      }

      const kind = chapterId
        ? 'novel_draft'
        : mode === 'writing'
          ? 'discussion'
          : 'instruction_result'

      const assistantMsg: WritingMessage = {
        id: `msg_${Date.now() + 1}`,
        role: 'assistant',
        kind,
        content: finalContent,
        reasoning: finalReasoning,
        chapterId,
        chapterTitle,
        savedChapterId,
        autoSaved,
        toolCalls: collectedToolCallsRef.current.length > 0 ? collectedToolCallsRef.current : undefined,
        metrics: finalMetrics,
        timestamp: Date.now(),
      }
      setMessages((prev) => [...prev, assistantMsg])

      if (chapterId) {
        const updated = await window.api.chapters.getAll(novel.id)
        setChapters(updated)
      }
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setStreaming(false)
      setStreamingContent('')
      setStreamingReasoning('')
      streamingContentRef.current = ''
      streamingReasoningRef.current = ''
      setStreamingMetrics(null)
    }
  }, [input, streaming, messages, mode, novel, workspace, settings, cards, inspirations, referencedItems, currentSessionId])

  // 兜底：手动把某条 AI 回复保存为章节
  const handleSaveAsChapter = useCallback(async (m: WritingMessage) => {
    if (!m.content?.trim()) return
    try {
      const list = await window.api.chapters.list(novel.id)
      const title = extractChapterTitle(m.content) || `第${list.length + 1}章`
      const meta = await window.api.chapters.add(novel.id, title, m.content)
      setMessages((prev) => prev.map((x) =>
        x.id === m.id
          ? { ...x, kind: 'novel_draft', chapterId: meta.id, chapterTitle: title, savedChapterId: meta.id, autoSaved: true }
          : x,
      ))
      setChapters(await window.api.chapters.getAll(novel.id))
    } catch (e) {
      console.error('[writing] 手动保存失败:', e)
      setError((e as Error).message)
    }
  }, [novel.id])

  // 撤销自动保存：删除对应章节，气泡恢复为讨论
  const handleUndoChapter = useCallback(async (m: WritingMessage) => {
    const id = m.savedChapterId || m.chapterId
    if (!id) return
    try {
      await window.api.chapters.delete(id)
      setMessages((prev) => prev.map((x) =>
        x.id === m.id
          ? { ...x, chapterId: undefined, chapterTitle: undefined, savedChapterId: undefined, autoSaved: false, kind: x.kind === 'novel_draft' ? 'discussion' : x.kind }
          : x,
      ))
      setChapters(await window.api.chapters.getAll(novel.id))
    } catch (e) {
      console.error('[writing] 撤销保存失败:', e)
      setError((e as Error).message)
    }
  }, [novel.id])

  // 消息上下文用于 TokenBar
  const tokenMessages = messages.map((m) => ({
    role: m.role,
    content: m.content,
    reasoning_content: m.reasoning,
  }))
  // 工具 schema（TokenBar 计入 tools token，与 API prompt 对齐）
  const activeTools = useMemo(
    () => [...STORY_TOOLS, ...INSTRUCTION_TOOLS, ...(searchOn && searchAvailable ? SEARCH_TOOLS : [])],
    [searchOn, searchAvailable],
  )

  return (
    <div className="flex h-full flex-col">
      {/* 顶部栏 */}
      <div className="flex items-center gap-2 border-b border-border px-4 py-2">
        <Button variant="ghost" size="icon" onClick={onBack}>
          <ArrowLeft size={18} />
        </Button>
        <BookOpen size={16} className="text-muted-foreground" />
        <span className="text-sm font-medium">{novel.title}</span>
        <div className="ml-2">
          <TokenBar
            inputText={input}
            messages={tokenMessages}
            maxContext={resolveActiveProfile(settings).model?.maxContext ?? 1_000_000}
            fixedText={searchOn && searchAvailable ? currentSystemPrompt + SEARCH_GUIDE_PROMPT : currentSystemPrompt}
            tools={activeTools}
          />
        </div>
        <div className="flex-1" />
        {streaming && streamingMetrics && (
          <div className="flex items-center gap-1.5 rounded-md bg-secondary/50 px-2 py-1 text-xs text-muted-foreground">
            <Gauge size={12} className={streaming ? 'animate-pulse text-green-500' : ''} />
            <span className="tabular-nums">
              {streamingMetrics.tokensPerSecond.toFixed(1)} tok/s
            </span>
            {streamingMetrics.firstTokenMs !== undefined && (
              <span className="opacity-60">
                · 首字 {(streamingMetrics.firstTokenMs / 1000).toFixed(1)}s
              </span>
            )}
            {streamingMetrics.durationMs > 0 && (
              <span className="opacity-60">
                · {(streamingMetrics.durationMs / 1000).toFixed(1)}s
              </span>
            )}
          </div>
        )}
      </div>

      <div className="flex flex-1 overflow-hidden">
        {/* 左栏：模式切换 + 会话列表 */}
        <div className="w-64 shrink-0 border-r border-border p-3">
          {/* 新建会话 */}
          <div className="mb-2 flex gap-1">
            <Button
              variant="outline"
              size="sm"
              className="flex-1"
              onClick={() => handleCreateSession('writing')}
              disabled={streaming}
            >
              <Plus size={12} className="mr-1" /> 写作
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="flex-1"
              onClick={() => handleCreateSession('instruction')}
              disabled={streaming}
            >
              <Plus size={12} className="mr-1" /> 指令
            </Button>
          </div>

          {/* 当前模式 */}
          <div className="mb-2 flex gap-1 rounded-md bg-secondary/30 p-1">
            <button
              onClick={() => handleSwitchMode('writing')}
              disabled={streaming}
              className={`flex-1 rounded px-2 py-1.5 text-xs font-medium disabled:opacity-50 ${
                mode === 'writing'
                  ? 'bg-background text-foreground shadow-sm'
                  : 'text-muted-foreground'
              }`}
            >
              ✍️ 写作
            </button>
            <button
              onClick={() => handleSwitchMode('instruction')}
              disabled={streaming}
              className={`flex-1 rounded px-2 py-1.5 text-xs font-medium disabled:opacity-50 ${
                mode === 'instruction'
                  ? 'bg-background text-foreground shadow-sm'
                  : 'text-muted-foreground'
              }`}
            >
              🔧 指令
            </button>
          </div>

          {/* 会话列表 */}
          <div className="mb-1 text-xs text-muted-foreground">会话列表</div>
          <div className="space-y-1 overflow-y-auto" style={{ maxHeight: 'calc(100vh - 280px)' }}>
            {sessions.length === 0 && (
              <div className="px-2 py-4 text-center text-xs text-muted-foreground">
                暂无会话
              </div>
            )}
            {sessions.map((s) => {
              const isActive = s.id === currentSessionId
              const isRenaming = renamingId === s.id
              const msgCount = (s.messages || []).length
              const typeLabel = (s.type || 'writing') === 'writing' ? '✍️' : '🔧'
              return (
                <div
                  key={s.id}
                  onClick={() => !isRenaming && handleSwitchSession(s.id)}
                  className={`group cursor-pointer rounded px-2 py-1.5 text-xs ${
                    isActive
                      ? 'bg-accent text-accent-foreground'
                      : 'hover:bg-accent/50'
                  }`}
                >
                  {isRenaming ? (
                    <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                      <input
                        autoFocus
                        value={renameValue}
                        onChange={(e) => setRenameValue(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') handleRenameSession(s.id)
                          if (e.key === 'Escape') { setRenamingId(null); setRenameValue('') }
                        }}
                        className="flex-1 rounded border border-border bg-background px-1 py-0.5 text-xs"
                      />
                      <button
                        onClick={() => handleRenameSession(s.id)}
                        className="text-green-600 hover:text-green-700"
                      >
                        <Check size={12} />
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-1">
                      <span>{typeLabel}</span>
                      <span className="flex-1 truncate">{s.title || '未命名'}</span>
                      <span className="opacity-50">{msgCount}</span>
                      <button
                        onClick={(e) => {
                          e.stopPropagation()
                          setRenamingId(s.id)
                          setRenameValue(s.title || '')
                        }}
                        className="opacity-0 group-hover:opacity-100 hover:text-primary"
                        title="重命名"
                      >
                        <Edit2 size={11} />
                      </button>
                      <button
                        onClick={(e) => {
                          e.stopPropagation()
                          handleDeleteSession(s.id)
                        }}
                        className="opacity-0 group-hover:opacity-100 hover:text-destructive"
                        title="删除"
                      >
                        <Trash2 size={11} />
                      </button>
                    </div>
                  )}
                </div>
              )
            })}
          </div>

          {/* 历史草稿（保留快捷入口） */}
          <div className="mt-3 mb-1 text-xs text-muted-foreground">历史草稿</div>
          <div className="space-y-1">
            {messages.filter((m) => m.kind === 'novel_draft' || m.chapterId).map((m) => (
              <button
                key={m.id}
                onClick={() =>
                  setPreviewChapter({
                    id: m.chapterId || '',
                    title: m.chapterTitle || '',
                    content: m.content,
                    chapterNumber: 0,
                    novelId: novel.id,
                    createdAt: m.timestamp,
                    updatedAt: m.timestamp,
                  })
                }
                className="block w-full truncate rounded px-2 py-1 text-left text-xs hover:bg-accent"
              >
                {m.chapterTitle || '未命名'}
              </button>
            ))}
          </div>
        </div>

        {/* 中间：主对话区 */}
        <div className="flex flex-1 flex-col">
          <div className="flex-1 overflow-y-auto p-4">
            <div className="mx-auto max-w-3xl space-y-4">
              {messages.length === 0 && !streaming && (
                <div className="flex h-full flex-col items-center justify-center text-muted-foreground">
                  <MessageSquare size={48} className="mb-3 opacity-20" />
                  <p className="text-sm">
                    {mode === 'writing'
                      ? '输入大纲开始创作，或切换到指令模式'
                      : '下达指令，如：合并卡片；更新第3章摘要'}
                  </p>
                </div>
              )}

              {messages.map((m) => (
                <MessageBubble
                  key={m.id}
                  message={m}
                  onPreviewChapter={(ch) => setPreviewChapter(ch)}
                  onSaveAsChapter={() => handleSaveAsChapter(m)}
                  onUndoChapter={() => handleUndoChapter(m)}
                />
              ))}

              {streaming && (
                <div className="space-y-2">
                  {streamingReasoning && (
                    <CollapsibleBlock label="💭 思考过程">
                      <pre className="whitespace-pre-wrap text-xs text-muted-foreground">
                        {streamingReasoning}
                      </pre>
                    </CollapsibleBlock>
                  )}
                  {streamingContent && (
                    <div className="rounded-lg bg-secondary/30 p-3">
                      <pre className="whitespace-pre-wrap text-sm">
                        {streamingContent}
                      </pre>
                    </div>
                  )}
                  {!streamingContent && !streamingReasoning && (
                    <div className="flex items-center gap-2 text-xs text-muted-foreground">
                      <Loader2 size={13} className="animate-spin" /> 生成中...
                    </div>
                  )}
                </div>
              )}

              {error && <p className="text-xs text-destructive">{error}</p>}
            </div>
          </div>

          {/* 底部输入框 */}
          <div className="border-t border-border p-3">
            <div className="mx-auto max-w-3xl">
              <textarea
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) handleSend()
                }}
                placeholder={
                  mode === 'writing'
                    ? '输入本章大纲，或与 AI 探讨剧情走向... (Ctrl+Enter 发送)'
                    : '下达指令，如：合并「小欧」和「欧阳天华」；更新第3章摘要... (Ctrl+Enter 发送)'
                }
                className="h-24 w-full resize-none rounded-md border border-border bg-background px-3 py-2 text-sm"
                disabled={streaming}
              />
              <div className="mt-2 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Button
                    variant={searchOn ? 'primary' : 'outline'}
                    size="sm"
                    onClick={() => setSearchOn((v) => !v)}
                    disabled={streaming || !searchAvailable}
                    title={
                      !searchAvailable
                        ? '请先在设置中启用联网检索并配置百度搜索 API Key'
                        : searchOn
                          ? '联网检索已开启（点击关闭）'
                          : '联网检索已关闭（点击开启）'
                    }
                  >
                    <Globe size={13} className="mr-1" /> 联网
                  </Button>
                  <span className="text-xs text-muted-foreground">Ctrl+Enter 发送</span>
                </div>
                <Button
                  variant="primary"
                  size="sm"
                  onClick={handleSend}
                  disabled={!input.trim() || streaming}
                >
                  <Send size={13} className="mr-1" /> 发送
                </Button>
              </div>
            </div>
          </div>
        </div>

        {/* 右栏：引用面板 */}
        <div className="w-72 shrink-0 overflow-y-auto border-l border-border p-3">
          <h3 className="mb-2 text-xs font-semibold text-muted-foreground">手动引用</h3>

          <div className="mb-3">
            <div className="mb-1 text-xs text-muted-foreground">章节（全文）</div>
            <div className="max-h-32 space-y-0.5 overflow-y-auto">
              {chapters.map((ch) => (
                <label key={ch.id} className="flex items-center gap-1 text-xs">
                  <input
                    type="checkbox"
                    checked={referencedItems.chapters.includes(ch.chapterNumber)}
                    onChange={(e) => {
                      setReferencedItems((prev) => ({
                        ...prev,
                        chapters: e.target.checked
                          ? [...prev.chapters, ch.chapterNumber]
                          : prev.chapters.filter((n) => n !== ch.chapterNumber),
                      }))
                    }}
                  />
                  <span className="truncate">
                    第{ch.chapterNumber}章 {ch.title}
                  </span>
                </label>
              ))}
            </div>
          </div>

          <div className="mb-3">
            <div className="mb-1 text-xs text-muted-foreground">章节摘要</div>
            <div className="max-h-32 space-y-0.5 overflow-y-auto">
              {chapters
                .filter((c) => c.summary)
                .map((ch) => (
                  <label key={ch.id} className="flex items-center gap-1 text-xs">
                    <input
                      type="checkbox"
                      checked={referencedItems.summaries.includes(ch.chapterNumber)}
                      onChange={(e) => {
                        setReferencedItems((prev) => ({
                          ...prev,
                          summaries: e.target.checked
                            ? [...prev.summaries, ch.chapterNumber]
                            : prev.summaries.filter((n) => n !== ch.chapterNumber),
                        }))
                      }}
                    />
                    <span className="truncate">第{ch.chapterNumber}章 摘要</span>
                  </label>
                ))}
            </div>
          </div>

          <div className="mb-3">
            <div className="mb-1 text-xs text-muted-foreground">卡片</div>
            <div className="max-h-32 space-y-0.5 overflow-y-auto">
              {cards.map((c) => (
                <label key={c.id} className="flex items-center gap-1 text-xs">
                  <input
                    type="checkbox"
                    checked={referencedItems.cards.includes(c.id)}
                    onChange={(e) => {
                      setReferencedItems((prev) => ({
                        ...prev,
                        cards: e.target.checked
                          ? [...prev.cards, c.id]
                          : prev.cards.filter((id) => id !== c.id),
                      }))
                    }}
                  />
                  <span className="truncate">[{c.type}] {c.name}</span>
                </label>
              ))}
            </div>
          </div>

          <div className="mb-3">
            <div className="mb-1 flex items-center justify-between text-xs text-muted-foreground">
              <span>灵感笔记</span>
              <span className="text-[10px] opacity-60">
                {settings.inspirationFreeAccess ? '自由访问已开启' : '默认不注入'}
              </span>
            </div>
            <div className="max-h-32 space-y-0.5 overflow-y-auto">
              {inspirations.length === 0 && (
                <p className="text-[11px] opacity-50">暂无灵感，可在小说页「灵感」中记录</p>
              )}
              {inspirations.map((n) => (
                <label key={n.id} className="flex items-center gap-1 text-xs">
                  <input
                    type="checkbox"
                    checked={(referencedItems.inspirations || []).includes(n.id)}
                    onChange={(e) => {
                      setReferencedItems((prev) => ({
                        ...prev,
                        inspirations: e.target.checked
                          ? [...(prev.inspirations || []), n.id]
                          : (prev.inspirations || []).filter((id) => id !== n.id),
                      }))
                    }}
                  />
                  <span className="truncate">{n.pinned ? '📌 ' : ''}{n.title}</span>
                </label>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* 章节预览（放大） */}
      {previewChapter && (
        <div className="fixed inset-0 z-50 flex flex-col bg-background">
          <div className="flex items-center justify-between border-b border-border px-4 py-2">
            <h2 className="text-sm font-semibold">{previewChapter.title}</h2>
            <div className="flex items-center gap-2">
              <span className="text-xs text-muted-foreground">字号</span>
              <input
                type="range"
                min="12"
                max="24"
                value={fontSize}
                onChange={(e) => setFontSize(parseInt(e.target.value))}
                className="w-24"
              />
              <Button
                variant="ghost"
                size="icon"
                onClick={() => setPreviewChapter(null)}
              >
                <X size={16} />
              </Button>
            </div>
          </div>
          <div className="flex-1 overflow-y-auto p-6">
            <div
              className="mx-auto max-w-3xl whitespace-pre-wrap leading-relaxed"
              style={{ fontSize: `${fontSize}px`, lineHeight: 1.7 }}
            >
              {previewChapter.content}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function MessageBubble({
  message,
  onPreviewChapter,
  onSaveAsChapter,
  onUndoChapter,
}: {
  message: WritingMessage
  onPreviewChapter: (ch: NovelChapter) => void
  onSaveAsChapter?: () => void
  onUndoChapter?: () => void
}) {
  const isUser = message.role === 'user'
  // 渲染回退：有 chapterId 视为 novel_draft 样式（即使 kind 退化为 discussion）
  const effectiveKind = message.kind === 'novel_draft' || message.chapterId
    ? 'novel_draft'
    : message.kind

  return (
    <div className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}>
      <div
        className={`max-w-[80%] rounded-lg p-3 ${
          isUser
            ? 'bg-primary text-primary-foreground'
            : effectiveKind === 'novel_draft'
              ? 'border border-border bg-secondary/40'
              : 'bg-secondary/30'
        }`}
      >
        {!isUser && message.reasoning && (
          <CollapsibleBlock label="💭 思考过程">
            <pre className="whitespace-pre-wrap text-xs text-muted-foreground">
              {message.reasoning}
            </pre>
          </CollapsibleBlock>
        )}

        {effectiveKind === 'novel_draft' ? (
          <div>
            <div className="mb-1 flex items-center gap-2">
              <span className="text-xs font-medium">
                {message.chapterTitle || '草稿'}
              </span>
              {message.autoSaved && (
                <span className="rounded bg-green-500/10 px-1.5 py-0.5 text-[10px] text-green-600">
                  ✅ 已自动保存为章节
                </span>
              )}
              <button
                onClick={() =>
                  onPreviewChapter({
                    id: message.chapterId || '',
                    title: message.chapterTitle || '',
                    content: message.content,
                    chapterNumber: 0,
                    novelId: '',
                    createdAt: message.timestamp,
                    updatedAt: message.timestamp,
                  })
                }
                className="flex items-center gap-0.5 text-xs text-primary hover:underline"
              >
                <Maximize2 size={11} /> 查看章节
              </button>
              {message.autoSaved && onUndoChapter && (
                <button
                  onClick={onUndoChapter}
                  className="text-[10px] text-muted-foreground hover:text-destructive"
                  title="删除该章节并恢复为讨论气泡"
                >
                  撤销
                </button>
              )}
            </div>
            <div className="line-clamp-6 whitespace-pre-wrap text-sm">
              {message.content}
            </div>
          </div>
        ) : (
          <div>
            <div className="whitespace-pre-wrap text-sm">{message.content}</div>
            {!isUser && onSaveAsChapter && message.content?.trim() && (
              <div className="mt-2 flex items-center gap-2">
                <button
                  onClick={onSaveAsChapter}
                  className="text-[10px] text-muted-foreground opacity-60 hover:text-primary"
                  title="把这条回复保存为章节"
                >
                  💾 保存为章节
                </button>
              </div>
            )}
          </div>
        )}

        {!isUser && (message.metrics || message.usage) && (
          <div className="mt-1 text-[10px] opacity-50">
            {message.metrics ? (
              <span className="tabular-nums">
                {message.metrics.model}
                {' · '}
                {message.metrics.tokensPerSecond.toFixed(1)} tok/s
                {' · '}
                {(message.metrics.durationMs / 1000).toFixed(1)}s
                {message.metrics.firstTokenMs !== undefined && (
                  <> · 首字 {(message.metrics.firstTokenMs / 1000).toFixed(1)}s</>
                )}
                {' · '}
                {message.metrics.completionTokens} tok 输出
                {message.metrics.totalTokens > 0 && (
                  <> · 共 {message.metrics.totalTokens} tok</>
                )}
              </span>
            ) : message.usage ? (
              <span>
                {message.usage.totalTokens} tok · {message.usage.completionTokens} 输出
              </span>
            ) : null}
          </div>
        )}
      </div>
    </div>
  )
}

function CollapsibleBlock({
  label,
  children,
}: {
  label: string
  children: React.ReactNode
}) {
  const [open, setOpen] = useState(false)
  return (
    <div className="mb-2">
      <button
        onClick={() => setOpen(!open)}
        className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
      >
        {open ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
        {label}
      </button>
      {open && (
        <div className="mt-1 max-h-60 overflow-y-auto">{children}</div>
      )}
    </div>
  )
}
