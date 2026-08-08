import { useState, useCallback, useRef } from 'react'
import type { Novel, Workspace, AppSettings, ToolCall } from '@/types'
import { ChapterSession, type SessionState } from '@/lib/agent/chapterSession'

export function useWriting(settings: AppSettings | null, workspace: Workspace | null, novel: Novel | null) {
  const [state, setState] = useState<SessionState>('IDLE')
  const [draft, setDraft] = useState('')
  const [reasoning, setReasoning] = useState('')
  const [error, setError] = useState('')
  const [toolCallInfo, setToolCallInfo] = useState('')
  const sessionRef = useRef<ChapterSession | null>(null)

  const initSession = useCallback(() => {
    if (!settings || !workspace || !novel) return
    sessionRef.current = new ChapterSession({
      settings,
      workspace,
      novel,
      onState: (s) => { setState(s); if (s === 'IDLE') setDraft('') },
      onContent: setDraft,
      onReasoning: setReasoning,
      onToolCall: (name) => setToolCallInfo(`正在查阅：${name}`),
      onError: (msg) => setError(msg),
    })
  }, [settings, workspace, novel])

  const sendOutline = useCallback(async (outline: string) => {
    setError('')
    await sessionRef.current?.sendOutline(outline)
  }, [])

  const rewrite = useCallback(async (instruction: string) => {
    setError('')
    if (sessionRef.current) {
      await sessionRef.current.sendOutline(sessionRef.current.outline, instruction)
    }
  }, [])

  const finalize = useCallback(async () => {
    setError('')
    await sessionRef.current?.finalize()
  }, [])

  const confirm = useCallback(async () => {
    await sessionRef.current?.confirm()
  }, [])

  const skip = useCallback(async () => {
    await sessionRef.current?.skip()
  }, [])

  const cancel = useCallback(() => {
    sessionRef.current?.cancel()
  }, [])

  return {
    state, draft, reasoning, error, toolCallInfo,
    initSession, sendOutline, rewrite, finalize, confirm, skip, cancel,
  }
}
