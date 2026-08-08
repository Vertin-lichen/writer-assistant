import { useState, useEffect, useCallback } from 'react'
import type { Novel, NovelChapter, NovelChapterMeta, Conversation, ImportableMessage } from '@/types'

export function useNovel(workspaceId?: string) {
  const [novels, setNovels] = useState<Novel[]>([])
  const [conversations, setConversations] = useState<Conversation[]>([])
  const [selectedNovel, setSelectedNovel] = useState<Novel | null>(null)
  const [chapters, setChapters] = useState<NovelChapterMeta[]>([])
  const [error, setError] = useState<string | null>(null)

  // 导入状态
  const [importing, setImporting] = useState(false)
  const [importStep, setImportStep] = useState<'idle' | 'selectConv' | 'selectMsgs' | 'importing'>('idle')
  const [importTargetNovelId, setImportTargetNovelId] = useState<string | null>(null)
  const [selectedConvId, setSelectedConvId] = useState<string | null>(null)
  const [importMessages, setImportMessages] = useState<ImportableMessage[]>([])

  const loadNovels = useCallback(async () => {
    const list = await window.api.novels.list(workspaceId)
    setNovels(list)
  }, [workspaceId])

  useEffect(() => {
    loadNovels()
  }, [loadNovels])

  const selectNovel = useCallback(async (novel: Novel) => {
    setSelectedNovel(novel)
    const chs = await window.api.chapters.list(novel.id)
    setChapters(chs)
  }, [])

  // 章节变更事件：创作区落库/删除章节后自动刷新列表（无需重选小说）
  useEffect(() => {
    const unsubscribe = window.api.onChaptersChanged(() => {
      if (selectedNovel) {
        window.api.chapters.list(selectedNovel.id).then(setChapters).catch(() => {})
      }
    })
    return unsubscribe
  }, [selectedNovel])

  const createNovel = useCallback(async (title: string, wsId?: string) => {
    const novel = await window.api.novels.create(title, wsId || workspaceId)
    setNovels((prev) => [novel, ...prev])
    return novel
  }, [workspaceId])

  const deleteNovel = useCallback(async (id: string) => {
    await window.api.novels.delete(id)
    setNovels((prev) => prev.filter((n) => n.id !== id))
    if (selectedNovel?.id === id) {
      setSelectedNovel(null)
      setChapters([])
    }
  }, [selectedNovel])

  const updateNovelTitle = useCallback(async (id: string, title: string) => {
    await window.api.novels.updateTitle(id, title)
    setNovels((prev) => prev.map((n) => (n.id === id ? { ...n, title } : n)))
    if (selectedNovel?.id === id) {
      setSelectedNovel({ ...selectedNovel, title })
    }
  }, [selectedNovel])

  const addChapter = useCallback(async (novelId: string, title: string, content?: string) => {
    const ch = await window.api.chapters.add(novelId, title, content)
    setChapters((prev) => [...prev, ch])
    return ch
  }, [])

  const updateChapter = useCallback(async (id: string, updates: Partial<NovelChapter>) => {
    const updated = await window.api.chapters.update(id, updates)
    if (updated) setChapters((prev) => prev.map((c) => (c.id === id ? updated : c)))
    return updated
  }, [])

  const deleteChapter = useCallback(async (id: string) => {
    await window.api.chapters.delete(id)
    setChapters((prev) => {
      const filtered = prev.filter((c) => c.id !== id)
      // 重新编号
      return filtered.map((c, i) => ({ ...c, chapterNumber: i + 1 }))
    })
  }, [])

  // 导入流程
  const startImport = useCallback(async (targetNovelId?: string) => {
    setImportTargetNovelId(targetNovelId || null)
    setImportStep('selectConv')
    setSelectedConvId(null)
    setImportMessages([])
    setImporting(true)
    // 加载对话列表（按当前工作区过滤）
    const convs = await window.api.conversations.list(workspaceId)
    setConversations(convs)
  }, [])

  const selectConversationForImport = useCallback(async (convId: string) => {
    setSelectedConvId(convId)
    const msgs = await window.api.messages.getAssistantMessages(convId)
    setImportMessages(
      msgs.map((m) => ({
        messageId: m.id,
        content: m.content.slice(0, 100),
        isSelected: true,
      })),
    )
    setImportStep('selectMsgs')
  }, [])

  const toggleMessageSelection = useCallback((msgId: string) => {
    setImportMessages((prev) =>
      prev.map((m) => (m.messageId === msgId ? { ...m, isSelected: !m.isSelected } : m)),
    )
  }, [])

  const selectAllMessages = useCallback(() => {
    setImportMessages((prev) => prev.map((m) => ({ ...m, isSelected: true })))
  }, [])

  const deselectAllMessages = useCallback(() => {
    setImportMessages((prev) => prev.map((m) => ({ ...m, isSelected: false })))
  }, [])

  const confirmImport = useCallback(async () => {
    if (!selectedConvId) return
    const selectedIds = importMessages.filter((m) => m.isSelected).map((m) => m.messageId)
    if (selectedIds.length === 0) {
      setError('请至少选择一条消息')
      return
    }

    setImportStep('importing')
    try {
      const novelId = await window.api.chapters.importFromConversation(
        selectedConvId,
        selectedIds,
        importTargetNovelId || undefined,
      )
      await loadNovels()
      // 如果是追加到已有小说，刷新章节
      if (importTargetNovelId && selectedNovel?.id === importTargetNovelId) {
        const chs = await window.api.chapters.list(importTargetNovelId)
        setChapters(chs)
      }
      setImportStep('idle')
      setImporting(false)
      return novelId
    } catch (err) {
      setError(err instanceof Error ? err.message : '导入失败')
      setImportStep('selectConv')
    }
  }, [selectedConvId, importMessages, importTargetNovelId, selectedNovel, loadNovels])

  const cancelImport = useCallback(() => {
    setImportStep('idle')
    setImporting(false)
    setSelectedConvId(null)
    setImportMessages([])
    setImportTargetNovelId(null)
  }, [])

  const clearError = useCallback(() => setError(null), [])

  return {
    novels,
    conversations,
    selectedNovel,
    chapters,
    error,
    importing,
    importStep,
    importTargetNovelId,
    selectedConvId,
    importMessages,
    selectNovel,
    createNovel,
    deleteNovel,
    updateNovelTitle,
    addChapter,
    updateChapter,
    deleteChapter,
    startImport,
    selectConversationForImport,
    toggleMessageSelection,
    selectAllMessages,
    deselectAllMessages,
    confirmImport,
    cancelImport,
    clearError,
    loadNovels,
  }
}
