import { useState, useEffect, useCallback, useRef } from 'react'
import { MessageSquare, BookOpen, Layers, Settings as SettingsIcon, ScrollText } from 'lucide-react'
import { useSettings } from '@/hooks/useSettings'
import { useChat } from '@/hooks/useChat'
import { useNovel } from '@/hooks/useNovel'
import { useWorkspace } from '@/hooks/useWorkspace'
import { ChatView } from '@/components/chat/ChatView'
import { SettingsView } from '@/components/settings/SettingsView'
import { NovelList } from '@/components/novel/NovelList'
import { NovelDetail } from '@/components/novel/NovelDetail'
import { ChapterEditor } from '@/components/novel/ChapterEditor'
import { ImportFromChat } from '@/components/novel/ImportFromChat'
import { ImportWizard } from '@/components/novel/ImportWizard'
import { WorkspaceSwitcher } from '@/components/workspace/WorkspaceSwitcher'
import { ModelSwitcher } from '@/components/common/ModelSwitcher'
import { StoryCardsView } from '@/components/cards/StoryCardsView'
import { WritingChat } from '@/components/writing/WritingChat'
import { LogsView } from '@/components/logs/LogsView'
import type { NovelChapter, NovelChapterMeta, PromptTemplate } from '@/types'
import { ReadingView } from '@/components/novel/ReadingView'

type View = 'chat' | 'novels' | 'cards' | 'settings' | 'writing' | 'logs'
type NovelSubView = 'list' | 'detail' | 'editor' | 'import' | 'fileImport' | 'reading'

export default function App() {
  const { settings, loading, update: updateSettings } = useSettings()
  const workspace = useWorkspace()
  const chat = useChat(settings, workspace.currentWorkspace?.id)
  const novel = useNovel(workspace.currentWorkspace?.id)

  const [view, setView] = useState<View>('chat')
  const [novelSubView, setNovelSubView] = useState<NovelSubView>('list')
  const [editingChapter, setEditingChapter] = useState<NovelChapterMeta | null>(null)
  const [readingChapters, setReadingChapters] = useState<NovelChapter[]>([])
  const [showImportWizard, setShowImportWizard] = useState(false)
  const [showWriting, setShowWriting] = useState(false)
  const [templates, setTemplates] = useState<PromptTemplate[]>([])
  const [backfillProgress, setBackfillProgress] = useState<{ done: number; total: number; current: string; phase: string } | null>(null)

  // 加载模板
  useEffect(() => {
    if (view === 'settings') {
      window.api.templates.list().then(setTemplates)
    }
  }, [view])

  // 模板操作
  const createTemplate = useCallback(async (name: string, content: string) => {
    const tpl = await window.api.templates.create(name, content)
    setTemplates((prev) => [...prev, tpl])
    return tpl
  }, [])

  const updateTemplate = useCallback(async (id: string, updates: Partial<PromptTemplate>) => {
    const updated = await window.api.templates.update(id, updates)
    setTemplates((prev) => prev.map((t) => (t.id === id ? updated : t)))
    return updated
  }, [])

  const deleteTemplate = useCallback(async (id: string) => {
    await window.api.templates.delete(id)
    setTemplates((prev) => prev.filter((t) => t.id !== id))
    return true
  }, [])

  // 小说操作
  const handleSelectNovel = useCallback(async (n: typeof novel.selectedNovel) => {
    await novel.selectNovel(n!)
    setNovelSubView('detail')
  }, [novel])

  const handleCreateNovel = useCallback(async (title: string) => {
    const n = await novel.createNovel(title)
    await novel.selectNovel(n)
    setNovelSubView('detail')
    return n
  }, [novel])

  const handleDeleteNovel = useCallback(async (id: string) => {
    await novel.deleteNovel(id)
    setNovelSubView('list')
  }, [novel])

  const handleAddChapter = useCallback(async (title: string) => {
    if (!novel.selectedNovel) return
    await novel.addChapter(novel.selectedNovel.id, title)
  }, [novel])

  const handleEditChapter = useCallback((ch: NovelChapterMeta) => {
    setEditingChapter(ch)
    setNovelSubView('editor')
  }, [])

  const handleUpdateChapter = useCallback(async (id: string, updates: Partial<NovelChapterMeta & { content: string }>) => {
    const updated = await novel.updateChapter(id, updates)
    setEditingChapter(updated)
  }, [novel])

  const handleDeleteChapter = useCallback(async (id: string) => {
    await novel.deleteChapter(id)
  }, [novel])

  const handleReadMerged = useCallback(async (ids: string[]) => {
    if (!novel.selectedNovel) return
    const all = await window.api.chapters.getAll(novel.selectedNovel.id)
    setReadingChapters(all.filter((c) => ids.includes(c.id)))
    setNovelSubView('reading')
  }, [novel.selectedNovel])

  const handleReadAll = useCallback(async () => {
    if (!novel.selectedNovel) return
    setReadingChapters(await window.api.chapters.getAll(novel.selectedNovel.id))
    setNovelSubView('reading')
  }, [novel.selectedNovel])

  const handleStartImport = useCallback(async (targetNovelId?: string) => {
    await novel.startImport(targetNovelId)
    setNovelSubView('import')
  }, [novel])

  const handleConfirmImport = useCallback(async () => {
    const novelId = await novel.confirmImport()
    if (novelId) {
      const novels = await window.api.novels.list(workspace.currentWorkspace?.id)
      const target = novels.find((n) => n.id === novelId)
      if (target) {
        await novel.selectNovel(target)
        setNovelSubView('detail')
      }
    }
  }, [novel, workspace.currentWorkspace?.id])

  const handleCancelImport = useCallback(() => {
    novel.cancelImport()
    setNovelSubView(novel.selectedNovel ? 'detail' : 'list')
  }, [novel])

  const handleFileImport = useCallback(() => {
    setShowImportWizard(true)
  }, [])

  const handleImportDone = useCallback(async (novelId: string) => {
    setShowImportWizard(false)
    if (novelId) {
      const novels = await window.api.novels.list(workspace.currentWorkspace?.id)
      const target = novels.find((n) => n.id === novelId)
      if (target) {
        await novel.selectNovel(target)
        setNovelSubView('detail')
      }
    }
  }, [novel, workspace.currentWorkspace?.id])

  const handleStartWriting = useCallback(() => {
    setShowWriting(true)
    setView('writing')
  }, [])

  const handleBackFromWriting = useCallback(() => {
    setShowWriting(false)
    setView('novels')
  }, [])

  const handleBackfill = useCallback(async (mode: 'new_only' | 'full') => {
    if (!workspace.currentWorkspace || !novel.selectedNovel || !settings) return
    const { backfillNovelMemory } = await import('@/lib/importBackfill')
    const controller = new AbortController()
    setBackfillProgress({ done: 0, total: 0, current: '开始处理...', phase: 'hierarchical' })
    try {
      const ws = workspace.currentWorkspace!
      // 防御性读取：policies 中可能未定义 minor/majorArcInterval，用 ?? 兜底默认值
      await backfillNovelMemory(settings, ws, novel.selectedNovel.id,
        (p) => setBackfillProgress({ done: p.done, total: p.total, current: p.current, phase: p.phase }),
        controller.signal,
        {
          mode,
          autoAcceptSummaries: false,
          autoAcceptCards: false,
          minorArcInterval: ws.policies.minorArcInterval ?? 5,
          majorArcInterval: ws.policies.majorArcInterval ?? 10,
        })
      setBackfillProgress(null)
      if (novel.selectedNovel) {
        await novel.selectNovel(novel.selectedNovel)
      }
    } catch (e) {
      console.error('[backfill] failed:', e)
      setBackfillProgress(null)
      alert(`回填失败：${(e as Error).message}`)
    }
  }, [workspace.currentWorkspace, novel.selectedNovel, settings])

  const handleUpdateNovelTitle = useCallback(async (title: string) => {
    if (novel.selectedNovel) {
      await novel.updateNovelTitle(novel.selectedNovel.id, title)
    }
  }, [novel])

  if (loading) {
    return (
      <div className="flex h-screen items-center justify-center">
        <p className="text-sm text-muted-foreground">加载中...</p>
      </div>
    )
  }

  return (
    <div className="flex h-screen flex-col bg-background text-foreground">
      {/* 导航栏 */}
      <div className="flex items-center gap-2 border-b border-border bg-secondary/30 px-2 py-1.5">
        <WorkspaceSwitcher
          workspaces={workspace.workspaces}
          current={workspace.currentWorkspace}
          onSwitch={workspace.switchWorkspace}
          onCreate={workspace.createWorkspace}
          onDuplicate={workspace.duplicateWorkspace}
          onDelete={workspace.deleteWorkspace}
          onUpdatePolicies={workspace.updatePolicies}
        />
        <div className="mx-1 h-5 w-px bg-border" />
        <NavButton
          active={view === 'chat'}
          onClick={() => setView('chat')}
          icon={<MessageSquare size={16} />}
          label="对话"
        />
        <NavButton
          active={view === 'novels'}
          onClick={() => {
            setView('novels')
            setNovelSubView('list')
          }}
          icon={<BookOpen size={16} />}
          label="小说"
        />
        <NavButton
          active={view === 'cards'}
          onClick={() => setView('cards')}
          icon={<Layers size={16} />}
          label="卡片"
        />
        <NavButton
          active={view === 'writing'}
          onClick={() => { setView('writing'); setShowWriting(true) }}
          icon={<BookOpen size={16} />}
          label="创作"
        />
        <NavButton
          active={view === 'logs'}
          onClick={() => setView('logs')}
          icon={<ScrollText size={16} />}
          label="日志"
        />
        <div className="flex-1" />
        {settings && (
          <div className="mr-2">
            <ModelSwitcher
              settings={settings}
              onUpdate={updateSettings}
              onOpenSettings={() => setView('settings')}
            />
          </div>
        )}
        <NavButton
          active={view === 'settings'}
          onClick={() => setView('settings')}
          icon={<SettingsIcon size={16} />}
          label="设置"
        />
      </div>

      {/* 主内容区 */}
      <div className="flex-1 overflow-hidden">
        {view === 'chat' && (
          <ChatView
            settings={settings}
            conversations={chat.conversations}
            currentConversation={chat.currentConversation}
            messages={chat.messages}
            documents={chat.documents}
            streaming={chat.streaming}
            streamingContent={chat.streamingContent}
            streamingReasoning={chat.streamingReasoning}
            showReasoning={chat.showReasoning}
            streamingMetrics={chat.streamingMetrics}
            error={chat.error}
            onSelectConversation={chat.selectConversation}
            onCreateConversation={chat.createConversation}
            onDeleteConversation={chat.deleteConversation}
            onSendMessage={chat.sendMessage}
            onStopStreaming={chat.stopStreaming}
            onUploadFile={chat.uploadFile}
            onDeleteDocument={chat.deleteDocument}
            onOpenSettings={() => setView('settings')}
            onDismissError={() => chat.setError(null)}
          />
        )}

        {view === 'settings' && settings && (
          <SettingsView
            settings={settings}
            onUpdate={updateSettings}
            onBack={() => setView('chat')}
            templates={templates}
            onCreateTemplate={createTemplate}
            onUpdateTemplate={updateTemplate}
            onDeleteTemplate={deleteTemplate}
          />
        )}

        {view === 'novels' && novelSubView === 'list' && !showImportWizard && (
          <NovelList
            novels={novel.novels}
            onSelect={handleSelectNovel}
            onCreate={handleCreateNovel}
            onDelete={handleDeleteNovel}
            onImport={handleFileImport}
          />
        )}

        {view === 'novels' && showImportWizard && (
          <ImportWizard
            workspaceId={workspace.currentWorkspace?.id}
            onBack={() => setShowImportWizard(false)}
            onImported={handleImportDone}
          />
        )}

        {view === 'novels' && novelSubView === 'detail' && novel.selectedNovel && (
          <NovelDetail
            novel={novel.selectedNovel}
            chapters={novel.chapters}
            workspaceId={workspace.currentWorkspace?.id}
            backfillProgress={backfillProgress}
            onBack={() => setNovelSubView('list')}
            onAddChapter={handleAddChapter}
            onDeleteChapter={handleDeleteChapter}
            onEditChapter={handleEditChapter}
            onUpdateTitle={handleUpdateNovelTitle}
            onReadMerged={handleReadMerged}
            onReadAll={handleReadAll}
            onBackfill={handleBackfill}
            onStartWriting={handleStartWriting}
          />
        )}

        {view === 'novels' && novelSubView === 'reading' && novel.selectedNovel && (
          <ReadingView
            title={novel.selectedNovel.title}
            chapters={readingChapters}
            onBack={() => setNovelSubView('detail')}
          />
        )}

        {view === 'novels' && novelSubView === 'editor' && editingChapter && (
          <ChapterEditor
            chapter={editingChapter}
            onBack={() => setNovelSubView('detail')}
            onUpdate={handleUpdateChapter}
          />
        )}

        {view === 'novels' && novelSubView === 'import' && (
          <ImportFromChat
            conversations={novel.conversations}
            selectedConvId={novel.selectedConvId}
            importMessages={novel.importMessages}
            importStep={novel.importStep as 'selectConv' | 'selectMsgs' | 'importing'}
            onSelectConversation={novel.selectConversationForImport}
            onToggleMessage={novel.toggleMessageSelection}
            onSelectAll={novel.selectAllMessages}
            onDeselectAll={novel.deselectAllMessages}
            onConfirm={handleConfirmImport}
            onCancel={handleCancelImport}
          />
        )}

        {view === 'cards' && <StoryCardsView workspaceId={workspace.currentWorkspace?.id} />}

        {view === 'writing' && showWriting && settings && workspace.currentWorkspace && novel.selectedNovel && (
          <WritingChat
            workspace={workspace.currentWorkspace}
            novel={novel.selectedNovel}
            settings={settings}
            onBack={handleBackFromWriting}
          />
        )}

        {view === 'logs' && (
          <LogsView onBack={() => setView('chat')} />
        )}
      </div>
    </div>
  )
}

function NavButton({
  active,
  onClick,
  icon,
  label,
}: {
  active: boolean
  onClick: () => void
  icon: React.ReactNode
  label: string
}) {
  return (
    <button
      onClick={onClick}
      className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
        active
          ? 'bg-background text-foreground shadow-sm'
          : 'text-muted-foreground hover:text-foreground'
      }`}
    >
      {icon}
      {label}
    </button>
  )
}
