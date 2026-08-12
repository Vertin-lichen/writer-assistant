import { useState, useCallback, useEffect, useRef } from 'react'
import { ArrowLeft, Send, Edit3, Check, SkipForward, X, Loader2, BookOpen } from 'lucide-react'
import type { Novel, Workspace, AppSettings, ToolCall, AgentRequestMessage } from '@/types'
import { Button } from '../common/Button'
import { Input } from '../common/Input'
import { ChapterSession, type SessionState } from '@/lib/agent/chapterSession'
import { PendingUpdatesView } from './PendingUpdatesView'
import { runInstructionLoop } from '@/lib/agent/instructionLoop'

interface Props {
  workspace: Workspace
  novel: Novel
  settings: AppSettings
  onBack: () => void
}

const STATE_LABELS: Record<SessionState, string> = {
  IDLE: '准备就绪',
  DRAFTING: '写作中...',
  REVIEWING: '待审阅',
  UPDATING: '更新中...',
  CONFIRMING: '待确认',
  ERROR: '出错',
}

const STATE_COLORS: Record<SessionState, string> = {
  IDLE: 'bg-secondary text-secondary-foreground',
  DRAFTING: 'bg-blue-500/10 text-blue-600',
  REVIEWING: 'bg-yellow-500/10 text-yellow-600',
  UPDATING: 'bg-purple-500/10 text-purple-600',
  CONFIRMING: 'bg-green-500/10 text-green-600',
  ERROR: 'bg-destructive/10 text-destructive',
}

export function WritingView({ workspace, novel, settings, onBack }: Props) {
  const [outline, setOutline] = useState('')
  const [rewriteInstruction, setRewriteInstruction] = useState('')
  const [displayContent, setDisplayContent] = useState('')
  const [reasoning, setReasoning] = useState('')
  const [state, setState] = useState<SessionState>('IDLE')
  const [toolCallInfo, setToolCallInfo] = useState('')
  const [error, setError] = useState('')
  const [showConfirm, setShowConfirm] = useState(false)
  const [chapterId, setChapterId] = useState<string | null>(null)
  const [hitCards, setHitCards] = useState<{ name: string; type: string }[]>([])
  const [mode, setMode] = useState<'writing' | 'instruction'>('writing')
  const [instructionInput, setInstructionInput] = useState('')
  const [instructionHistory, setInstructionHistory] = useState<{ role: string; content: string }[]>([])
  const [instructionResponse, setInstructionResponse] = useState('')
  const [instructionRunning, setInstructionRunning] = useState(false)
  const instructionAbortRef = useRef<AbortController | null>(null)

  const sessionRef = useRef<ChapterSession | null>(null)

  useEffect(() => {
    const session = new ChapterSession({
      settings,
      workspace,
      novel,
      onState: (s) => {
        setState(s)
        if (s === 'IDLE') { setDisplayContent(''); setHitCards([]) }
        if (s === 'REVIEWING' && sessionRef.current) {
          setHitCards(sessionRef.current.hitCards.map((c) => ({ name: c.name, type: c.type })))
        }
      },
      onContent: setDisplayContent,
      onReasoning: setReasoning,
      onToolCall: (name) => setToolCallInfo(`正在查阅：${name}`),
      onError: (msg) => setError(msg),
    })
    sessionRef.current = session

    // 恢复上次会话（旧版兼容：用迁移后的固定 id）
    window.api.sessions.load(`wc_${novel.id}`).then((saved) => {
      if (saved && (saved as { draft?: string }).draft) {
        const old = saved as { draft?: string; outline?: string; chapterId?: string | null }
        setOutline(old.outline || '')
        setDisplayContent(old.draft || '')
        session.outline = old.outline || ''
        session.draft = old.draft || ''
        if (old.chapterId) session.chapterId = old.chapterId
      }
    })

    return () => sessionRef.current?.cancel()
  }, [])

  const handleSendOutline = useCallback(async () => {
    if (!outline.trim() || state !== 'IDLE') return
    setError('')
    setToolCallInfo('')
    setRewriteInstruction('')
    await sessionRef.current?.sendOutline(outline.trim())
  }, [outline, state])

  const handleRewrite = useCallback(async () => {
    if (!rewriteInstruction.trim() || state !== 'REVIEWING') return
    setError('')
    setToolCallInfo('')
    await sessionRef.current?.sendOutline(sessionRef.current.outline, rewriteInstruction.trim())
    setRewriteInstruction('')
  }, [rewriteInstruction, state])

  const handleFinalize = useCallback(async () => {
    setError('')
    await sessionRef.current?.finalize()
    if (sessionRef.current?.state === 'CONFIRMING') {
      setShowConfirm(true)
    }
  }, [])

  const handleSkip = useCallback(async () => {
    await sessionRef.current?.skip()
    setShowConfirm(false)
  }, [])

  const handleConfirmDone = useCallback(async () => {
    if (sessionRef.current) {
      await sessionRef.current.confirm()
    }
    setShowConfirm(false)
  }, [])

  // 构建指令模式的 systemPrompt
  const buildInstructionSystemPrompt = async () => {
    const [arcs, chapters, cards] = await Promise.all([
      window.api.arcSummaries.list(novel.id),
      window.api.chapters.list(novel.id),
      window.api.storyCards.list(workspace.id),
    ])
    const arcText = arcs.map((a) => `第${a.fromChapter}-${a.toChapter}章：${a.content}`).join('\n') || '（暂无）'
    const chapterIndex = chapters.map((c) => `第${c.chapterNumber}章《${c.title}》${c.summary ? '：' + c.summary : ''}`).join('\n')
    const cardIndex = cards.map((c) => `【${c.type}·${c.name}】${c.aliases ? `(${c.aliases})` : ''}`).join('\n') || '（暂无）'

    return `你是小说《${novel.title}》的创作助手。用户会给你下达指令，你根据指令操作故事数据。\n\n# 当前故事概况\n## 卷总结\n${arcText}\n\n## 章节索引\n${chapterIndex || '（暂无章节）'}\n\n## 设定卡片目录\n${cardIndex}\n\n你可以使用工具来读取章节正文、查阅卡片详情、搜索故事内容，以及创建/更新卡片、章节摘要和卷总结。\n请根据用户指令选择合适的工具执行任务，并在完成后用简洁的文字总结你的操作。`
  }

  // 发送指令
  const handleSendInstruction = async () => {
    if (!instructionInput.trim() || instructionRunning) return
    const input = instructionInput.trim()
    setInstructionInput('')
    const newHistory = [...instructionHistory, { role: 'user', content: input }]
    setInstructionHistory(newHistory)
    setInstructionResponse('')
    setInstructionRunning(true)

    const abort = new AbortController()
    instructionAbortRef.current = abort

    try {
      const sysPrompt = await buildInstructionSystemPrompt()
      const agentHistory = newHistory
        .filter((m) => m.role === 'user' || m.role === 'assistant')
        .map((m) => ({ role: m.role as 'user' | 'assistant', content: m.content }))

      const result = await runInstructionLoop(
        settings, sysPrompt, input, workspace.id, novel.id,
        workspace.policies.autoUpdateCards,
        agentHistory as AgentRequestMessage[],
        {
          onContent: (c) => setInstructionResponse(c),
          onToolCall: (name) => {
            setInstructionHistory((prev) => [...prev, { role: 'system', content: `调用工具：${name}` }])
          },
          onToolResult: (name, result) => {
            setInstructionHistory((prev) => [...prev, { role: 'system', content: `工具结果：${result.slice(0, 200)}` }])
          },
        },
        abort.signal,
      )
      setInstructionHistory((prev) => [...prev, { role: 'assistant', content: result || '操作完成' }])
      setInstructionResponse('')
    } catch (e) {
      setInstructionHistory((prev) => [...prev, { role: 'assistant', content: `出错：${(e as Error).message}` }])
    } finally {
      setInstructionRunning(false)
    }
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 border-b border-border px-4 py-3">
        <Button variant="ghost" size="icon" onClick={onBack}><ArrowLeft size={18} /></Button>
        <BookOpen size={16} className="text-muted-foreground" />
        <span className="text-sm font-medium">{novel.title}</span>
        <span className={`ml-2 rounded-full px-2 py-0.5 text-xs font-medium ${STATE_COLORS[state]}`}>
          {STATE_LABELS[state]}
        </span>
        <div className="flex-1" />
      </div>

      <div className="flex flex-1 overflow-hidden">
        {/* 左侧：模式切换 + 输入 */}
        <div className="flex w-80 flex-col border-r border-border p-3">
          {/* 模式切换 Tab */}
          <div className="mb-3 flex gap-1 rounded-md bg-secondary/30 p-1">
            <button
              onClick={() => setMode('writing')}
              className={`flex-1 rounded px-2 py-1.5 text-xs font-medium transition-colors ${
                mode === 'writing' ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground'
              }`}
            >
              ✍️ 写作
            </button>
            <button
              onClick={() => setMode('instruction')}
              className={`flex-1 rounded px-2 py-1.5 text-xs font-medium transition-colors ${
                mode === 'instruction' ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground'
              }`}
            >
              🔧 指令
            </button>
          </div>

          {mode === 'writing' ? (
            <>
              <label className="mb-1 text-xs font-medium text-muted-foreground">本章大纲</label>
              {hitCards.length > 0 && (
                <div className="mb-2 flex flex-wrap gap-1">
                  {hitCards.map((c, i) => (
                    <span key={i} className="inline-flex items-center rounded-full border border-border px-2 py-0.5 text-xs text-muted-foreground">
                      {c.type === 'character' ? '👤' : c.type === 'scene' ? '🌍' : c.type === 'setting' ? '📜' : c.type === 'timeline' ? '📅' : '📦'}
                      {c.name}
                    </span>
                  ))}
                </div>
              )}
              <textarea
                value={outline}
                onChange={(e) => setOutline(e.target.value)}
                placeholder="输入章节大纲，如：主角在森林中遭遇狼群袭击，带伤逃脱后发现神秘洞穴..."
                className="flex-1 resize-none rounded-md border border-border bg-background px-3 py-2 text-sm"
                disabled={state !== 'IDLE' && state !== 'REVIEWING'}
              />
              <div className="mt-2 space-y-2">
                {state === 'IDLE' && (
                  <Button variant="primary" className="w-full" onClick={handleSendOutline} disabled={!outline.trim()}>
                    <Send size={14} className="mr-1" /> 开始写作
                  </Button>
                )}
                {state === 'REVIEWING' && (
                  <>
                    <Input
                      value={rewriteInstruction}
                      onChange={(e) => setRewriteInstruction(e.target.value)}
                      placeholder="改写要求（可选）..."
                      onKeyDown={(e) => e.key === 'Enter' && handleRewrite()}
                    />
                    <div className="flex gap-1">
                      <Button variant="outline" size="sm" onClick={handleRewrite} disabled={!rewriteInstruction.trim()}>
                        <Edit3 size={13} className="mr-1" /> 改写
                      </Button>
                      <Button variant="primary" size="sm" onClick={handleFinalize}>
                        <Check size={13} className="mr-1" /> 定稿
                      </Button>
                    </div>
                  </>
                )}
                {state === 'DRAFTING' && (
                  <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    <Loader2 size={13} className="animate-spin" />
                    {toolCallInfo || '生成中...'}
                  </div>
                )}
              </div>
              {error && <p className="mt-2 text-xs text-destructive">{error}</p>}
            </>
          ) : (
            /* 指令模式 */
            <div className="flex flex-1 flex-col">
              <label className="mb-1 text-xs font-medium text-muted-foreground">下达指令</label>
              <textarea
                value={instructionInput}
                onChange={(e) => setInstructionInput(e.target.value)}
                placeholder="如：帮我构建主角的角色卡片\n更新第3章的摘要\n创建第1-5章的卷总结"
                className="mb-2 h-24 resize-none rounded-md border border-border bg-background px-3 py-2 text-sm"
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) handleSendInstruction()
                }}
              />
              <Button variant="primary" className="mb-3" onClick={handleSendInstruction} disabled={!instructionInput.trim() || instructionRunning}>
                <Send size={14} className="mr-1" /> 发送指令 (Ctrl+Enter)
              </Button>
              {/* 指令历史 */}
              <div className="flex-1 overflow-y-auto space-y-2">
                {instructionHistory.map((msg, i) => (
                  <div key={i} className={`rounded-md p-2 text-xs ${
                    msg.role === 'user' ? 'bg-primary/5' :
                    msg.role === 'assistant' ? 'bg-secondary/30' : 'bg-muted/20'
                  }`}>
                    <span className="font-medium">
                      {msg.role === 'user' ? '我' : msg.role === 'assistant' ? 'AI' : '系统'}：
                    </span>
                    <span className="whitespace-pre-wrap">{msg.content}</span>
                  </div>
                ))}
                {instructionResponse && (
                  <div className="rounded-md bg-secondary/30 p-2 text-xs">
                    <span className="font-medium">AI：</span>
                    <span className="whitespace-pre-wrap">{instructionResponse}</span>
                  </div>
                )}
                {instructionRunning && (
                  <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    <Loader2 size={13} className="animate-spin" /> 执行中...
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* 右侧：正文区域 */}
        <div className="flex flex-1 flex-col">
          {reasoning && (
            <div className="border-b border-border/50 bg-secondary/20 px-4 py-2">
              <p className="text-xs text-muted-foreground">思考过程：</p>
              <p className="mt-0.5 text-xs text-muted-foreground/70 whitespace-pre-wrap">{reasoning}</p>
            </div>
          )}
          <div className="flex-1 overflow-y-auto p-4">
            {displayContent ? (
              state === 'REVIEWING' ? (
                // REVIEWING 态：正文可手动编辑，改动同步进 session.draft
                <div className="mx-auto flex h-full max-w-3xl flex-col">
                  <p className="mb-1 shrink-0 text-xs text-muted-foreground">待审阅：可直接编辑正文，或输入改写要求让 AI 重写</p>
                  <textarea
                    value={displayContent}
                    onChange={(e) => {
                      setDisplayContent(e.target.value)
                      sessionRef.current?.manualEdit(e.target.value)
                    }}
                    className="w-full flex-1 resize-none rounded-md border border-border bg-background px-3 py-2 text-sm leading-relaxed outline-none focus:border-primary/50"
                  />
                </div>
              ) : (
                <div className="mx-auto max-w-3xl whitespace-pre-wrap text-sm leading-relaxed">{displayContent}</div>
              )
            ) : (
              <div className="flex h-full flex-col items-center justify-center text-muted-foreground">
                <BookOpen size={40} className="mb-3 opacity-30" />
                <p className="text-sm">输入大纲后开始写作</p>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 确认对话框 */}
      {showConfirm && sessionRef.current && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/80">
          <div className="max-h-[80vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-border bg-background shadow-xl">
            <div className="border-b border-border px-4 py-3">
              <h2 className="text-base font-semibold">确认更新</h2>
            </div>
            {sessionRef.current && (
              <PendingUpdatesView
                chapterId={sessionRef.current.chapterId || ''}
                workspaceId={workspace.id}
                onDone={handleConfirmDone}
                onSkip={handleSkip}
              />
            )}
          </div>
        </div>
      )}
    </div>
  )
}
