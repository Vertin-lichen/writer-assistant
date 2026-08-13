const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('api', {
  // 对话
  conversations: {
    list: (workspaceId) => ipcRenderer.invoke('conversations:list', workspaceId),
    create: (title) => ipcRenderer.invoke('conversations:create', title),
    delete: (id) => ipcRenderer.invoke('conversations:delete', id),
    updateTitle: (id, title) => ipcRenderer.invoke('conversations:updateTitle', id, title),
  },
  // 消息
  messages: {
    list: (conversationId) => ipcRenderer.invoke('messages:list', conversationId),
    add: (msg) => ipcRenderer.invoke('messages:add', msg),
    getAssistantMessages: (conversationId) => ipcRenderer.invoke('messages:getAssistantMessages', conversationId),
  },
  // 文档
  documents: {
    list: (conversationId) => ipcRenderer.invoke('documents:list', conversationId),
    add: (doc) => ipcRenderer.invoke('documents:add', doc),
    delete: (id) => ipcRenderer.invoke('documents:delete', id),
    parseFile: (filePath) => ipcRenderer.invoke('documents:parseFile', filePath),
  },
  // 对话框
  dialog: {
    openFile: () => ipcRenderer.invoke('dialog:openFile'),
    saveFile: (defaultName) => ipcRenderer.invoke('dialog:saveFile', defaultName),
  },
  file: {
    write: (filePath, content) => ipcRenderer.invoke('file:write', filePath, content),
  },
  // 提示词模板
  templates: {
    list: () => ipcRenderer.invoke('templates:list'),
    create: (name, content) => ipcRenderer.invoke('templates:create', name, content),
    update: (id, updates) => ipcRenderer.invoke('templates:update', id, updates),
    delete: (id) => ipcRenderer.invoke('templates:delete', id),
  },
  // 小说
  novels: {
    list: (workspaceId) => ipcRenderer.invoke('novels:list', workspaceId),
    create: (title, workspaceId) => ipcRenderer.invoke('novels:create', title, workspaceId),
    delete: (id) => ipcRenderer.invoke('novels:delete', id),
    updateTitle: (id, title) => ipcRenderer.invoke('novels:updateTitle', id, title),
  },
  // 章节（list 返回元数据；get/getAll 读正文文件）
  chapters: {
    list: (novelId) => ipcRenderer.invoke('chapters:list', novelId),
    get: (id) => ipcRenderer.invoke('chapters:get', id),
    getAll: (novelId) => ipcRenderer.invoke('chapters:getAll', novelId),
    add: (novelId, title, content) => ipcRenderer.invoke('chapters:add', novelId, title, content),
    update: (id, updates) => ipcRenderer.invoke('chapters:update', id, updates),
    delete: (id) => ipcRenderer.invoke('chapters:delete', id),
    importFromConversation: (conversationId, selectedMessageIds, targetNovelId) =>
      ipcRenderer.invoke('chapters:importFromConversation', conversationId, selectedMessageIds, targetNovelId),
  },
  // 工作区
  workspaces: {
    list: () => ipcRenderer.invoke('workspaces:list'),
    create: (name, novelTitle) => ipcRenderer.invoke('workspaces:create', name, novelTitle),
    updatePolicies: (id, policies) => ipcRenderer.invoke('workspaces:updatePolicies', id, policies),
    rename: (id, name) => ipcRenderer.invoke('workspaces:rename', id, name),
    duplicate: (id, newName) => ipcRenderer.invoke('workspaces:duplicate', id, newName),
    delete: (id) => ipcRenderer.invoke('workspaces:delete', id),
  },
  // 故事卡片（create/update 的 revisionMeta 可选：传入则同步写 cardRevisions 留痕）
  storyCards: {
    list: (workspaceId, type) => ipcRenderer.invoke('storyCards:list', workspaceId, type),
    create: (card, revisionMeta) => ipcRenderer.invoke('storyCards:create', card, revisionMeta),
    update: (id, updates, revisionMeta) => ipcRenderer.invoke('storyCards:update', id, updates, revisionMeta),
    delete: (id) => ipcRenderer.invoke('storyCards:delete', id),
    setPinned: (id, pinned) => ipcRenderer.invoke('storyCards:setPinned', id, pinned),
    revisions: (cardId) => ipcRenderer.invoke('storyCards:revisions', cardId),
    rollback: (cardId, revisionId) => ipcRenderer.invoke('storyCards:rollback', cardId, revisionId),
  },
  // 卷总结
  arcSummaries: {
    list: (novelId) => ipcRenderer.invoke('arcSummaries:list', novelId),
    add: (novelId, fromChapter, toChapter, content, level) =>
      ipcRenderer.invoke('arcSummaries:add', novelId, fromChapter, toChapter, content, level),
    update: (id, content) => ipcRenderer.invoke('arcSummaries:update', id, content),
    delete: (id) => ipcRenderer.invoke('arcSummaries:delete', id),
  },
  // 待确认更新
  pendingUpdates: {
    list: (workspaceId, status) => ipcRenderer.invoke('pendingUpdates:list', workspaceId, status),
    add: (items) => ipcRenderer.invoke('pendingUpdates:add', items),
    setStatus: (id, status, editedPayload) =>
      ipcRenderer.invoke('pendingUpdates:setStatus', id, status, editedPayload),
    clear: (workspaceId, chapterId) => ipcRenderer.invoke('pendingUpdates:clear', workspaceId, chapterId),
    prune: (workspaceId) => ipcRenderer.invoke('pendingUpdates:prune', workspaceId),
  },
  // Agent 只读工具（供 storyTools 执行器调用；P4 注册主进程实现）
  storyTools: {
    getOutline: (workspaceId) => ipcRenderer.invoke('storyTools:getOutline', workspaceId),
    readChapter: (workspaceId, n) => ipcRenderer.invoke('storyTools:readChapter', workspaceId, n),
    readChapterSummaries: (workspaceId, from, to) =>
      ipcRenderer.invoke('storyTools:readChapterSummaries', workspaceId, from, to),
    readCard: (workspaceId, name) => ipcRenderer.invoke('storyTools:readCard', workspaceId, name),
    listCards: (workspaceId, type) => ipcRenderer.invoke('storyTools:listCards', workspaceId, type),
    searchStory: (workspaceId, keyword) =>
      ipcRenderer.invoke('storyTools:searchStory', workspaceId, keyword),
    listInspirations: (workspaceId) => ipcRenderer.invoke('storyTools:listInspirations', workspaceId),
    readInspiration: (workspaceId, keyword) => ipcRenderer.invoke('storyTools:readInspiration', workspaceId, keyword),
  },
  // 设置
  importer: {
    pickAndParse: () => ipcRenderer.invoke('import:pickAndParse'),
  },
  settings: {
    get: () => ipcRenderer.invoke('settings:get'),
    update: (updates) => ipcRenderer.invoke('settings:update', updates),
  },
  // API 方案工具（拉取模型列表 / 测试连接）
  profiles: {
    fetchModels: (profileId) => ipcRenderer.invoke('profiles:fetchModels', profileId),
    testConnection: (profileId) => ipcRenderer.invoke('profiles:testConnection', profileId),
  },
  // 灵感笔记
  inspirations: {
    list: (novelId) => ipcRenderer.invoke('inspirations:list', novelId),
    get: (id) => ipcRenderer.invoke('inspirations:get', id),
    create: (payload) => ipcRenderer.invoke('inspirations:create', payload),
    update: (id, updates) => ipcRenderer.invoke('inspirations:update', id, updates),
    delete: (id) => ipcRenderer.invoke('inspirations:delete', id),
    search: (workspaceId, keyword) => ipcRenderer.invoke('inspirations:search', workspaceId, keyword),
  },
  // 章节变更订阅（小说列表自动刷新）
  onChaptersChanged: (cb) => {
    const listener = () => cb()
    ipcRenderer.on('chapters:changed', listener)
    return () => ipcRenderer.removeListener('chapters:changed', listener)
  },
  // 创作会话变更订阅（双端实时同步：桌面 WritingChat 自动刷新）
  onSessionsChanged: (cb) => {
    const listener = (event, novelId) => cb(novelId)
    ipcRenderer.on('sessions:changed', listener)
    return () => ipcRenderer.removeListener('sessions:changed', listener)
  },
  // 创作会话持久化（多会话模型）
  sessions: {
    listByNovel: (novelId) => ipcRenderer.invoke('sessions:listByNovel', novelId),
    create: (payload) => ipcRenderer.invoke('sessions:create', payload),
    save: (session) => ipcRenderer.invoke('sessions:save', session),
    load: (id) => ipcRenderer.invoke('sessions:load', id),
    delete: (id) => ipcRenderer.invoke('sessions:delete', id),
    rename: (id, title) => ipcRenderer.invoke('sessions:rename', id, title),
    clear: (novelId) => ipcRenderer.invoke('sessions:clear', novelId),
  },
  // Token 计数（精确，加载 DeepSeek 官方 tokenizer）
  tokens: {
    count: (text) => ipcRenderer.invoke('tokens:count', text),
    countMessages: (messages) => ipcRenderer.invoke('tokens:countMessages', messages),
    countRequest: (payload) => ipcRenderer.invoke('tokens:countRequest', payload),
    status: () => ipcRenderer.invoke('tokens:status'),
  },
  // 应用信息与更新检查
  app: {
    getVersion: () => ipcRenderer.invoke('app:getVersion'),
    openExternal: (url) => ipcRenderer.invoke('app:openExternal', url),
    getLocalChangelog: () => ipcRenderer.invoke('app:getLocalChangelog'),
  },
  updates: {
    check: () => ipcRenderer.invoke('updates:check'),
  },
  // Agent 日志系统
  agentLogs: {
    list: (filter) => ipcRenderer.invoke('agentLogs:list', filter),
    get: (id) => ipcRenderer.invoke('agentLogs:get', id),
    stats: () => ipcRenderer.invoke('agentLogs:stats'),
    export: (filter) => ipcRenderer.invoke('agentLogs:export', filter),
    cleanup: () => ipcRenderer.invoke('agentLogs:cleanup'),
    clearAll: () => ipcRenderer.invoke('agentLogs:clearAll'),
    getSettings: () => ipcRenderer.invoke('agentLogs:getSettings'),
    updateSettings: (updates) => ipcRenderer.invoke('agentLogs:updateSettings', updates),
    write: (entry) => ipcRenderer.invoke('agentLogs:write', entry),
  },
  // 联网检索（百度搜索 + 网页抓取，主进程执行）
  searchTools: {
    search: (payload) => ipcRenderer.invoke('searchTools:search', payload),
    fetch: (payload) => ipcRenderer.invoke('searchTools:fetch', payload),
    test: (apiKey) => ipcRenderer.invoke('searchTools:test', apiKey),
  },
  // 远程访问（手机 PWA 连接用）
  remote: {
    generatePairCode: () => ipcRenderer.invoke('remote:generatePairCode'),
    getStatus: () => ipcRenderer.invoke('remote:getStatus'),
    revoke: () => ipcRenderer.invoke('remote:revoke'),
  },
})
