import type {
  AppSettings,
  ArcSummary,
  CardRevision,
  CardRevisionMeta,
  Conversation,
  InspirationNote,
  InspirationNoteMeta,
  Message,
  NovelChapter,
  NovelChapterMeta,
  PendingUpdate,
  PendingUpdateInput,
  PendingUpdateStatus,
  PromptTemplate,
  Novel,
  StoryCard,
  StoryCardType,
  UploadedDocument,
  Workspace,
  WorkspacePolicies,
  ImportableMessage,
  ToolCall,
  ToolDefinition,
  AgentRequestMessage,
  CallOverrides,
  AgentLogEntry,
  AgentLogFilter,
  AgentLogSettings,
  AgentLogStats,
  WritingChatData,
  SearchResult,
  FetchResult,
} from '@/types'

// 全局 API 类型（由 preload.js 注入）
declare global {
  interface Window {
    api: {
      conversations: {
        list: (workspaceId?: string) => Promise<Conversation[]>
        create: (title?: string) => Promise<Conversation>
        delete: (id: string) => Promise<boolean>
        updateTitle: (id: string, title: string) => Promise<boolean>
      }
      messages: {
        list: (conversationId: string) => Promise<Message[]>
        add: (msg: Omit<Message, 'id' | 'timestamp'>) => Promise<Message>
        getAssistantMessages: (conversationId: string) => Promise<{ id: string; content: string }[]>
      }
      documents: {
        list: (conversationId: string) => Promise<UploadedDocument[]>
        add: (doc: Omit<UploadedDocument, 'id' | 'uploadedAt'>) => Promise<UploadedDocument>
        delete: (id: string) => Promise<boolean>
        parseFile: (filePath: string) => Promise<{ success: boolean; content?: string; error?: string; fileName?: string; fileSize?: number }>
      }
      dialog: {
        openFile: () => Promise<string | null>
        saveFile: (defaultName: string) => Promise<string | null>
      }
      file: {
        write: (filePath: string, content: string) => Promise<boolean>
      }
      templates: {
        list: () => Promise<PromptTemplate[]>
        create: (name: string, content: string) => Promise<PromptTemplate>
        update: (id: string, updates: Partial<PromptTemplate>) => Promise<PromptTemplate>
        delete: (id: string) => Promise<boolean>
      }
      novels: {
        list: (workspaceId?: string) => Promise<Novel[]>
        create: (title?: string, workspaceId?: string) => Promise<Novel>
        delete: (id: string) => Promise<boolean>
        updateTitle: (id: string, title: string) => Promise<boolean>
      }
      chapters: {
        list: (novelId: string) => Promise<NovelChapterMeta[]>
        get: (id: string) => Promise<NovelChapter | null>
        getAll: (novelId: string) => Promise<NovelChapter[]>
        add: (novelId: string, title?: string, content?: string) => Promise<NovelChapterMeta>
        update: (id: string, updates: Partial<NovelChapter>) => Promise<NovelChapterMeta | null>
        delete: (id: string) => Promise<boolean>
        importFromConversation: (conversationId: string, selectedMessageIds: string[], targetNovelId?: string) => Promise<string>
      }
      workspaces: {
        list: () => Promise<Workspace[]>
        create: (name?: string, novelTitle?: string) => Promise<Workspace>
        updatePolicies: (id: string, policies: Partial<WorkspacePolicies>) => Promise<Workspace>
        rename: (id: string, name: string) => Promise<Workspace>
        duplicate: (id: string, newName?: string) => Promise<Workspace | null>
        delete: (id: string) => Promise<boolean>
      }
      storyCards: {
        list: (workspaceId: string, type?: StoryCardType) => Promise<StoryCard[]>
        create: (card: Partial<StoryCard> & { workspaceId: string; type: StoryCardType; name: string }, revisionMeta?: CardRevisionMeta) => Promise<StoryCard>
        update: (id: string, updates: Partial<StoryCard>, revisionMeta?: CardRevisionMeta) => Promise<StoryCard | null>
        delete: (id: string) => Promise<boolean>
        setPinned: (id: string, pinned: boolean) => Promise<StoryCard | null>
        revisions: (cardId: string) => Promise<CardRevision[]>
        rollback: (cardId: string, revisionId: string) => Promise<boolean>
      }
      arcSummaries: {
        list: (novelId: string) => Promise<ArcSummary[]>
        add: (novelId: string, fromChapter: number, toChapter: number, content: string, level?: 'minor' | 'major') => Promise<ArcSummary>
        update: (id: string, content: string) => Promise<ArcSummary | null>
        delete: (id: string) => Promise<boolean>
      }
      pendingUpdates: {
        list: (workspaceId: string, status?: PendingUpdateStatus) => Promise<PendingUpdate[]>
        add: (items: PendingUpdateInput[]) => Promise<boolean>
        setStatus: (id: string, status: PendingUpdateStatus, editedPayload?: string) => Promise<boolean>
        clear: (workspaceId: string, chapterId?: string) => Promise<boolean>
        prune: (workspaceId: string) => Promise<boolean>
      }
      storyTools: {
        getOutline: (workspaceId: string) => Promise<string>
        readChapter: (workspaceId: string, n: number) => Promise<string>
        readChapterSummaries: (workspaceId: string, from: number, to: number) => Promise<string>
        readCard: (workspaceId: string, name: string) => Promise<string>
        listCards: (workspaceId: string, type?: StoryCardType) => Promise<string>
        searchStory: (workspaceId: string, keyword: string) => Promise<string>
        listInspirations: (workspaceId: string) => Promise<string>
        readInspiration: (workspaceId: string, keyword: string) => Promise<string>
      }
      importer: {
        pickAndParse: () => Promise<{ fileName: string; text?: string; error?: string }[] | null>
      }
      settings: {
        get: () => Promise<AppSettings>
        update: (updates: Partial<AppSettings>) => Promise<AppSettings>
      }
      profiles: {
        fetchModels: (profileId: string) => Promise<{ ok: boolean; models?: string[]; error?: string }>
        testConnection: (profileId: string) => Promise<{ ok: boolean; status?: number; error?: string }>
      }
      inspirations: {
        list: (novelId: string) => Promise<InspirationNoteMeta[]>
        get: (id: string) => Promise<InspirationNote | null>
        create: (payload: { novelId: string; workspaceId: string; title: string; content?: string; tags?: string; pinned?: boolean }) => Promise<InspirationNoteMeta>
        update: (id: string, updates: Partial<InspirationNote>) => Promise<InspirationNoteMeta | null>
        delete: (id: string) => Promise<boolean>
        search: (workspaceId: string, keyword?: string) => Promise<InspirationNote[]>
      }
      onChaptersChanged: (cb: () => void) => () => void
      onSessionsChanged: (cb: (novelId?: string) => void) => () => void
      sessions: {
        listByNovel: (novelId: string) => Promise<WritingChatData[]>
        create: (payload: { novelId: string; workspaceId: string; title?: string; type?: 'writing' | 'instruction' }) => Promise<WritingChatData>
        save: (session: WritingChatData) => Promise<boolean>
        load: (id: string) => Promise<WritingChatData | null>
        delete: (id: string) => Promise<boolean>
        rename: (id: string, title: string) => Promise<boolean>
        clear: (novelId: string) => Promise<boolean>
      }
      tokens: {
        count: (text: string) => Promise<number>
        countMessages: (messages: AgentRequestMessage[]) => Promise<{ input: number; reasoning: number; output: number; total: number }>
        countRequest: (payload: { systemPrompt?: string; messages?: AgentRequestMessage[]; tools?: ToolDefinition[] }) => Promise<{ input: number; reasoning: number; output: number; tools: number; system: number; total: number }>
        status: () => Promise<{ loaded: boolean; hasFile: boolean }>
      }
      app: {
        getVersion: () => Promise<string>
        openExternal: (url: string) => Promise<boolean>
        getLocalChangelog: () => Promise<{ ok: boolean; content?: string; error?: string }>
      }
      updates: {
        check: () => Promise<{ ok: boolean; latest?: string; body?: string; url?: string; publishedAt?: string; error?: string }>
      }
      agentLogs: {
        list: (filter: AgentLogFilter) => Promise<AgentLogEntry[]>
        get: (id: string) => Promise<AgentLogEntry | null>
        stats: () => Promise<AgentLogStats>
        export: (filter: AgentLogFilter) => Promise<string>
        cleanup: () => Promise<boolean>
        clearAll: () => Promise<boolean>
        getSettings: () => Promise<AgentLogSettings>
        updateSettings: (updates: Partial<AgentLogSettings>) => Promise<AgentLogSettings>
        write: (entry: Partial<AgentLogEntry> & { type: AgentLogEntry['type'] }) => Promise<boolean>
      }
      searchTools: {
        search: (payload: { query: string; topK?: number; recencyFilter?: string; apiKey?: string }) => Promise<SearchResult[]>
        fetch: (payload: { url: string; maxChars?: number }) => Promise<FetchResult>
        test: (apiKey: string) => Promise<{ ok: boolean; count?: number; error?: string }>
      }
      remote: {
        generatePairCode: () => Promise<{ code: string; expiresAt: number; deviceId: string; lanIp?: string; relayUrl?: string }>
        getStatus: () => Promise<{
          deviceId: string
          relayServer: string
          remoteEnabled: boolean
          remoteMode: string
          hasToken: boolean
          localHealthy: boolean | null
          localDetail: { deviceId?: string; hasToken?: boolean } | null
          relayPcConnected: number | null
        }>
        revoke: () => Promise<boolean>
      }
    }
  }
}

export {}
