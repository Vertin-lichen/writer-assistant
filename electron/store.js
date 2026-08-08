const Store = require('electron-store')

// 数据存储单例：仅放元数据与小实体；章节正文外迁到 userData/novels/<id>/chapters/*.md
const store = new Store({
  name: 'writer-assistant-data',
  defaults: {
    conversations: [],
    messages: [],
    documents: [],
    promptTemplates: [],
    novels: [],
    chapters: [],
    workspaces: [],
    storyCards: [],
    cardRevisions: [],
    arcSummaries: [],
    pendingUpdates: [],
    writingSessions: [],
    inspirations: [],
    agentLogSettings: {
      enabled: true,
      logAgentCall: true,
      logToolCall: true,
      logCardChange: true,
      logChapterChange: true,
      logSessionEvent: true,
      verbose: false,
      retainDays: 30,
    },
    settings: {
      apiKey: '',
      baseUrl: 'https://api.deepseek.com',
      model: 'deepseek-v4-flash',
      responseMode: 'fast',
      reasoningEffort: 'high',
      temperature: 1.0,
      maxTokens: 4096,
      responseFormat: 'text',
      systemPrompt: '你是一个有帮助的AI助手。',
      selectedPromptTemplateId: null,
      dataVersion: 1,
      currentWorkspaceId: 'ws_default',
      // Agent 提示词覆盖（空字符串 → 走代码内 DEFAULT_* 常量）
      updaterPrompt: '',
      backfillSummaryPrompt: '',
      arcSummaryPrompt: '',
      backfillHierarchicalPrompt: '',
      backfillMajorArcPrompt: '',
      writingSystemPromptBase: '',
      writingModeGuide: '',
      diagnosticSystemPrompt: '',
      // 多方案（Profile）架构
      apiProfiles: [],
      activeProfileId: '',
      autoFailover: false,
      // 联网检索（百度千帆 AI 搜索）
      searchEnabled: false,
      baiduSearchApiKey: '',
      searchTopK: 8,
      searchBudget: 3,
      fetchBudget: 3,
      searchSnippetMaxChars: 400,
      fetchMaxChars: 6000,
      searchRecencyFilter: '',
      searchPlannerEnabled: false,
      // 灵感笔记自由访问（默认关闭）
      inspirationFreeAccess: false,
    },
  },
})

function generateId() {
  return Date.now().toString(36) + Math.random().toString(36).substring(2, 9)
}

module.exports = { store, generateId }
