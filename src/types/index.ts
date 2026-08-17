// ===== 对话相关 =====
export interface Conversation {
  id: string
  title: string
  createdAt: number
  updatedAt: number
  /** 所属工作区；null/undefined 视为默认工作区（迁移补齐） */
  workspaceId?: string | null
}

export interface Message {
  id: string
  conversationId: string
  role: 'user' | 'assistant' | 'system'
  content: string
  reasoningContent?: string
  timestamp: number
  // 性能指标
  metrics?: MessageMetrics
}

export interface MessageMetrics {
  /** 输出 token 数 */
  completionTokens: number
  /** 提示 token 数 */
  promptTokens: number
  /** 总 token 数 */
  totalTokens: number
  /** 生成耗时（毫秒） */
  durationMs: number
  /** 输出速度（tokens/秒） */
  tokensPerSecond: number
  /** 模型名称 */
  model: string
  /** 首 token 到达耗时（毫秒） */
  firstTokenMs?: number
  /** 思考 token 数 */
  reasoningTokens?: number
}

// ===== 上传文档 =====
export interface UploadedDocument {
  id: string
  conversationId: string
  fileName: string
  fileSize: number
  content: string
  uploadedAt: number
}

// ===== 提示词模板 =====
export interface PromptTemplate {
  id: string
  name: string
  content: string
  isDefault: boolean
  createdAt: number
}

// ===== 小说 =====
export interface Novel {
  id: string
  title: string
  sourceConversationId?: string
  createdAt: number
  updatedAt: number
  /** 所属工作区；迁移时每本小说自动建同名工作区并回写 */
  workspaceId?: string | null
}

export interface NovelChapter {
  id: string
  novelId: string
  chapterNumber: number
  title: string
  content: string
  sourceMessageId?: string
  createdAt: number
  updatedAt: number
  /** 章节摘要（定稿后由更新 Agent 起草、用户确认后回填） */
  summary?: string
  /** 正文字符数（正文外迁到文件后，store 只保留计数） */
  charCount?: number
}

/** 章节元数据（chapters:list 返回，不含正文） */
export type NovelChapterMeta = Omit<NovelChapter, 'content'>

// ===== 设置 =====
/** 响应模式：fast=快速(无思考), think=思考(high), deep_think=深度思考(max) */
export type ResponseMode = 'fast' | 'think' | 'deep_think'
export type ResponseFormat = 'text' | 'json_object'

export interface AppSettings {
  apiKey: string
  baseUrl: string
  /** 模型名称 */
  model: string
  responseMode: ResponseMode
  /** 思考强度：high / max（仅在 think/deep_think 模式下生效） */
  reasoningEffort: 'high' | 'max'
  temperature: number
  maxTokens: number
  responseFormat: ResponseFormat
  systemPrompt: string
  selectedPromptTemplateId: string | null
  /** 数据版本号（迁移用），当前目标 3 */
  dataVersion?: number
  /** 当前工作区 ID */
  currentWorkspaceId?: string
  /** Agent 提示词覆盖（空字符串/undefined 使用代码默认值） */
  updaterPrompt?: string
  backfillSummaryPrompt?: string
  arcSummaryPrompt?: string
  /** 回填层级提示词（5章卷+逐章摘要+卡片） */
  backfillHierarchicalPrompt?: string
  /** 回填大卷提示词（10章卷） */
  backfillMajorArcPrompt?: string
  /** 创作区系统提示词头部 */
  writingSystemPromptBase?: string
  /** 创作区模式引导 */
  writingModeGuide?: string
  /** 诊断模式系统提示词 */
  diagnosticSystemPrompt?: string
  /** API 方案列表（多方案架构） */
  apiProfiles?: ApiProfile[]
  /** 当前生效方案 ID */
  activeProfileId?: string
  /** 请求失败时是否自动切换下一方案 */
  autoFailover?: boolean

  // ===== 联网检索（百度千帆 AI 搜索） =====
  /** 全局检索开关（默认 false） */
  searchEnabled?: boolean
  /** 百度千帆 AI 搜索 API Key（独立配置，不复用对话 API Key） */
  baiduSearchApiKey?: string
  /** 单角度返回条数（默认 8） */
  searchTopK?: number
  /** 单轮对话内最大搜索次数（默认 3） */
  searchBudget?: number
  /** 单轮对话内最大抓取次数（默认 3） */
  fetchBudget?: number
  /** 单条搜索结果注入上下文的最大字符数（默认 400） */
  searchSnippetMaxChars?: number
  /** 单次抓取网页正文最大字符数（默认 6000） */
  fetchMaxChars?: number
  /** 时效过滤：'' | 'week' | 'month' | 'semiyear' | 'year'（默认 ''） */
  searchRecencyFilter?: string
  /** 可选规划器开关（默认 false，开启后多角度分解+预搜） */
  searchPlannerEnabled?: boolean

  // ===== 灵感笔记自由访问 =====
  /** 灵感自由访问开关（默认 false）。开启后创作AI自动读取全部灵感注入上下文，且创作模式允许改写灵感 */
  inspirationFreeAccess?: boolean

  // ===== 远程访问（P0-5：手机 / 异地协同） =====
  /** 中转服务器地址（wss://...），留空则仅局域网 */
  relayServer?: string
  /** 远程访问总开关 */
  remoteEnabled?: boolean
  /** 远程模式：auto（自动选最优）/ local（仅局域网）/ remote（强制中转） */
  remoteMode?: 'auto' | 'local' | 'remote'
}

// ===== 联网检索结果类型 =====
export interface SearchResult {
  id: number
  title: string
  url: string
  snippet: string
  date?: string
  website?: string
}

export interface FetchResult {
  url: string
  title: string
  content: string
  length: number
  kind: 'web' | 'github'
}

// ===== API 请求 =====
export interface ChatRequestMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string | null
  tool_call_id?: string
  tool_calls?: ToolCall[]
  /** 思考模式工具轮次回传思维链（DeepSeek 官方要求） */
  reasoning_content?: string
}

export interface StreamChunk {
  content: string
  reasoningContent: string
  /** SSE 末尾的 usage 统计（如果 API 返回） */
  usage?: {
    promptTokens?: number
    completionTokens?: number
    totalTokens?: number
    /** 思考 token 数（DeepSeek 官方 completion_tokens_details.reasoning_tokens） */
    reasoningTokens?: number
  }
  /** 首 token 到达耗时（毫秒） */
  firstTokenMs?: number
}

// ===== 导入对话 =====
export interface ImportableMessage {
  messageId: string
  content: string
  isSelected: boolean
}

// ===== 工作区 =====
export interface WorkspacePolicies {
  /** 每 N 章生成卷总结，默认 5（向后兼容，与 minorArcInterval 同义） */
  arcSummaryInterval: number
  /** 小卷间隔，默认 5（5章一卷） */
  minorArcInterval: number
  /** 大卷间隔，默认 10（10章一卷） */
  majorArcInterval: number
  /** 注入最近几章摘要，默认 10 */
  recentSummaryWindow: number
  /** 注入最近几章全文，默认 1 */
  fullTextChapters: number
  /** 上下文 token 预算，默认 30000 */
  contextTokenBudget: number
  /** 卡片变更是否免确认，默认 false */
  autoUpdateCards: boolean
  /** 写正文档位，默认 deep_think */
  writingMode: ResponseMode
  /** 摘要/抽取档位，默认 fast */
  summaryMode: ResponseMode
}

export interface Workspace {
  id: string
  name: string
  policies: WorkspacePolicies
  createdAt: number
}

/** 默认工作区固定 ID */
export const DEFAULT_WORKSPACE_ID = 'ws_default'

export const DEFAULT_WORKSPACE_POLICIES: WorkspacePolicies = {
  arcSummaryInterval: 5,
  minorArcInterval: 5,
  majorArcInterval: 10,
  recentSummaryWindow: 10,
  fullTextChapters: 1,
  contextTokenBudget: 700_000,
  autoUpdateCards: true,
  writingMode: 'deep_think',
  summaryMode: 'fast',
}

// ===== 灵感笔记 =====
export interface InspirationNote {
  id: string
  novelId: string
  workspaceId: string
  /** 灵感标题，如「男主黑化伏笔」 */
  title: string
  /** 正文（Markdown），外迁到文件 */
  content: string
  /** 逗号分隔标签（可选） */
  tags?: string
  /** 置顶（默认仍不注入上下文，仅排序靠前） */
  pinned: boolean
  createdAt: number
  updatedAt: number
}

/** 灵感元数据（inspirations:list 返回，不含正文） */
export type InspirationNoteMeta = Omit<InspirationNote, 'content'>

// ===== 故事卡片 =====
export type StoryCardType = 'character' | 'scene' | 'setting' | 'timeline' | 'item'

export interface StoryCard {
  id: string
  workspaceId: string
  type: StoryCardType
  name: string
  /** 逗号分隔别名，用于自动命中 */
  aliases: string
  /** JSON 字符串（固定模板 + 备注区） */
  content: string
  pinned: boolean
  firstAppearanceChapter: number | null
  updatedAtChapter: number | null
  version: number
  updatedAt: number
}

export interface CardRevision {
  id: string
  cardId: string
  chapterNumber: number
  changeNote: string
  oldContent: string
  newContent: string
  createdAt: number
}

// ===== 卷总结 =====
export interface ArcSummary {
  id: string
  novelId: string
  fromChapter: number
  toChapter: number
  content: string
  /** 层级：minor=5章卷，major=10章卷。旧数据无此字段视为 minor */
  level?: 'minor' | 'major'
  createdAt: number
}

// ===== 待确认更新 =====
export type PendingUpdateStatus = 'pending' | 'accepted' | 'rejected' | 'edited'

export interface CardChange {
  /** 目标卡片名（create 时为新卡名） */
  card: string
  action: 'create' | 'update'
  /** create 必填 */
  type?: StoryCardType
  /** update：JSON 合并补丁 */
  patch?: Record<string, unknown>
  /** create：完整 JSON */
  content?: Record<string, unknown>
  /** 变更说明（如"第3章与狼帮打斗受伤"） */
  note: string
}

export type PendingUpdatePayload =
  | { kind: 'chapter_summary'; summary: string }
  | { kind: 'card_change'; change: CardChange }

export interface PendingUpdate {
  id: string
  workspaceId: string
  chapterId: string
  kind: 'chapter_summary' | 'card_change'
  /** PendingUpdatePayload 的 JSON */
  payload: string
  status: PendingUpdateStatus
  createdAt: number
}

/** pendingUpdates.add 的入参形状 */
export interface PendingUpdateInput {
  workspaceId: string
  chapterId: string
  kind: 'chapter_summary' | 'card_change'
  payload: string
}

/** storyCards.create/update 的留痕元信息（可选） */
export interface CardRevisionMeta {
  changeNote: string
  chapterNumber: number
}

// ===== 工具调用（Agent） =====
export interface ToolDefinition {
  type: 'function'
  function: {
    name: string
    description: string
    /** JSON Schema */
    parameters: Record<string, unknown>
    strict?: boolean
  }
}

export interface ToolCall {
  id: string
  type: 'function'
  function: { name: string; arguments: string }
}

export type AgentRequestMessage =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string | null; tool_calls?: ToolCall[]; reasoning_content?: string }
  | { role: 'tool'; tool_call_id: string; content: string }

export interface CallOverrides {
  responseMode?: ResponseMode
  reasoningEffort?: 'high' | 'max'
  responseFormat?: ResponseFormat
  maxTokens?: number
  temperature?: number
  baseUrl?: string
}

// ===== 创作会话持久化（旧版，保留向后兼容） =====
export interface WritingSession {
  novelId: string
  outline: string
  draft: string
  state: string
  chapterId: string | null
  reasoning: string
  savedAt: number
}

// ===== 创作区（新版聊天式） =====
export type WritingMessageKind =
  | 'outline'
  | 'novel_draft'
  | 'discussion'
  | 'instruction_result'
  | 'tool_event'

export interface WritingMessage {
  id: string
  role: 'user' | 'assistant' | 'system'
  kind: WritingMessageKind
  content: string
  reasoning?: string
  chapterId?: string
  chapterTitle?: string
  /** 系统自动保存时回填的章节 ID（气泡上的「已自动保存」标记依据） */
  savedChapterId?: string
  /** 该消息是否为系统自动保存的章节 */
  autoSaved?: boolean
  toolCalls?: { id: string; name: string; args: unknown; result: string }[]
  usage?: {
    promptTokens: number
    completionTokens: number
    reasoningTokens: number
    totalTokens: number
  }
  /** 完整 metrics（含 tok/s、TTFT） */
  metrics?: MessageMetrics
  timestamp: number
}

export interface WritingChatData {
  id: string
  novelId: string
  workspaceId: string
  /** 会话标题（用户可重命名） */
  title?: string
  /** 会话类型：写作 / 指令隔离 */
  type: 'writing' | 'instruction'
  messages: WritingMessage[]
  mode: 'writing' | 'instruction'
  referencedItems: {
    chapters: number[]
    cards: string[]
    summaries: number[]
    /** 灵感笔记 ID 列表（勾选注入；旧数据无此字段视为空） */
    inspirations?: string[]
  }
  createdAt?: number
  savedAt: number
}

// ===== Agent 日志 =====
export type AgentLogType =
  | 'agent_call'
  | 'tool_call'
  | 'card_change'
  | 'chapter_change'
  | 'session_event'
  | 'error'

export interface AgentLogEntry {
  id: string
  timestamp: number
  type: AgentLogType
  sessionId: string
  novelId?: string
  chapterId?: string
  workspaceId?: string

  model?: string
  /** 实际命中的 API 方案 ID（多方案架构，undefined 为旧数据/默认） */
  profileId?: string
  mode?: 'writing' | 'instruction' | 'summary' | 'updater' | 'backfill' | 'search'
  systemPromptHash?: string
  messageCount?: number
  responseLength?: number
  reasoningLength?: number
  usage?: {
    promptTokens: number
    completionTokens: number
    reasoningTokens?: number
    totalTokens: number
  }
  durationMs?: number
  toolRounds?: number

  messages?: AgentRequestMessage[]
  response?: string
  reasoning?: string

  toolName?: string
  toolArgs?: unknown
  toolResult?: string

  changeKind?: 'create' | 'update' | 'delete' | 'merge'
  entityType?: 'card' | 'chapter' | 'arc_summary'
  entityId?: string
  entityName?: string
  before?: unknown
  after?: unknown

  error?: { message: string; stack?: string; code?: string }
  note?: string
}

export interface AgentLogFilter {
  type?: AgentLogType
  sessionId?: string
  novelId?: string
  chapterId?: string
  workspaceId?: string
  from?: number
  to?: number
  limit?: number
  offset?: number
}

export interface AgentLogStats {
  total: number
  byType: Record<string, number>
  totalTokens: number
  totalCalls: number
  dateRange: { from: number; to: number } | null
}

export interface AgentLogSettings {
  enabled: boolean
  logAgentCall: boolean
  logToolCall: boolean
  logCardChange: boolean
  logChapterChange: boolean
  logSessionEvent: boolean
  verbose: boolean
  retainDays: number
}

export const DEFAULT_LOG_SETTINGS: AgentLogSettings = {
  enabled: true,
  logAgentCall: true,
  logToolCall: true,
  logCardChange: true,
  logChapterChange: true,
  logSessionEvent: true,
  verbose: false,
  retainDays: 30,
}

// ===== 模型预设 =====
export interface ModelPreset {
  id: string
  label: string
  model: string
  maxOutput: number
  maxContext: number
  description: string
}

export const MODEL_PRESETS: ModelPreset[] = [
  {
    id: 'v4-flash',
    label: 'DeepSeek V4 Flash (硅基流动)',
    model: 'deepseek-ai/DeepSeek-V4-Flash',   // ← 硅基流动真实 ID
    maxOutput: 384_000,
    maxContext: 1_000_000,
    description: '快速响应 · 384K 输出 · 1M 上下文',
  },
  {
    id: 'v4-pro',
    label: 'DeepSeek V4 Pro (硅基流动)',
    model: 'deepseek-ai/DeepSeek-V4-Pro',     // ← 硅基流动真实 ID
    maxOutput: 384_000,    // ← 硅基流动 V4-Pro 实际 384K 输出（原 8_192 不准确）
    maxContext: 1_000_000, // ← 硅基流动 V4-Pro 实际 1M 上下文（原 128_000 不准确）
    description: '高质量推理 · 384K 输出 · 1M 上下文',
  },
]

export function getPresetByModel(model: string): ModelPreset {
  return MODEL_PRESETS.find((p) => p.model === model) || MODEL_PRESETS[0]
}

// ===== API 方案（Profile）=====
/** 供应商协议类型：deepseek 与 siliconflow 参数协议一致（V4 均支持 thinking/reasoning_effort） */
export type ApiProvider = 'deepseek' | 'siliconflow' | 'openai'

export interface ProfileModel {
  id: string                 // 模型 ID，如 'deepseek-ai/DeepSeek-V4-Flash'
  label: string              // 显示名，如 'DeepSeek V4 Flash'
  maxOutput: number          // 输出上限（maxTokens 上限提示用）
  maxContext: number         // 上下文上限（TokenBar 用）
  supportsThinking: boolean  // 是否支持思考模式
  /** 思考协议（缺省按 provider+模型名推断；「管理模型」中可改） */
  thinkingProfile?: ThinkingProfile
  /** 可选思考档位（如 ['high','max']）；空数组 = 仅开关无档位 */
  effortOptions?: string[]
}

/** 思考协议：各渠道的 thinking 参数格式差异 */
export type ThinkingProfile =
  | 'deepseek'           // DeepSeek 官方：thinking:{type:'enabled'} + reasoning_effort(high/max)
  | 'sf_bool'            // 硅基流动：enable_thinking 布尔 + reasoning_effort(high/max)（DeepSeek-V4 系）
  | 'sf_bool_no_effort'  // 硅基流动：仅 enable_thinking 布尔（GLM/Qwen3 系，无档位）
  | 'none'               // 无思考参数（DeepSeek-R1 恒思考 / 不支持思考 / openai 兼容默认）

/** 按 provider + 模型 ID 推断思考协议与档位（模板打标与老数据迁移共用） */
export function inferThinkingProfile(
  provider: ApiProvider,
  modelId: string,
): { thinkingProfile: ThinkingProfile; effortOptions: string[] } {
  if (provider === 'deepseek') return { thinkingProfile: 'deepseek', effortOptions: ['high', 'max'] }
  if (provider === 'siliconflow') {
    if (/DeepSeek-V4/i.test(modelId)) return { thinkingProfile: 'sf_bool', effortOptions: ['high', 'max'] }
    if (/GLM|Qwen/i.test(modelId)) return { thinkingProfile: 'sf_bool_no_effort', effortOptions: [] }
    return { thinkingProfile: 'none', effortOptions: [] } // R1 等恒思考模型
  }
  return { thinkingProfile: 'none', effortOptions: [] }
}

export interface ApiProfile {
  id: string
  name: string               // 如 '硅基流动'
  provider: ApiProvider
  baseUrl: string
  apiKey: string
  models: ProfileModel[]
  activeModelId: string
  /** 工具轮次是否回传 reasoning_content；undefined → 按 provider 推断 */
  echoReasoningContent?: boolean
  /** 是否参与自动切换（failover 队列） */
  failoverEnabled?: boolean
}

/** 硅基流动常用模型 ID（作为输入建议项，非限定列表；以硅基流动模型中心实时列表为准） */
export const COMMON_SF_MODELS: string[] = [
  'deepseek-ai/DeepSeek-V4-Flash',
  'deepseek-ai/DeepSeek-V4-Pro',
  'deepseek-ai/DeepSeek-R1',
  'Pro/zai-org/GLM-5.1',
  'Pro/zai-org/GLM-4.7',
  'Qwen/Qwen3.6-35B-A3B',
  'Qwen/Qwen3-8B',
  'THUDM/glm-4-9b-chat',
]

/** 内置模板：硅基流动 */
export const SILICONFLOW_PRESET: ProviderPreset = {
  key: 'siliconflow',
  name: '硅基流动',
  provider: 'siliconflow',
  baseUrl: 'https://api.siliconflow.cn/v1',
  models: [
    { id: 'deepseek-ai/DeepSeek-V4-Flash', label: 'DeepSeek V4 Flash', maxOutput: 384_000, maxContext: 1_000_000, supportsThinking: true, thinkingProfile: 'sf_bool', effortOptions: ['high', 'max'] },
    { id: 'deepseek-ai/DeepSeek-V4-Pro',   label: 'DeepSeek V4 Pro',   maxOutput: 384_000, maxContext: 1_000_000, supportsThinking: true, thinkingProfile: 'sf_bool', effortOptions: ['high', 'max'] },
    { id: 'deepseek-ai/DeepSeek-R1',       label: 'DeepSeek R1',       maxOutput: 16_384,  maxContext: 128_000,  supportsThinking: true, thinkingProfile: 'none', effortOptions: [] },
    { id: 'Pro/zai-org/GLM-5.1',           label: 'GLM-5.1',           maxOutput: 16_384,  maxContext: 128_000,  supportsThinking: true, thinkingProfile: 'sf_bool_no_effort', effortOptions: [] },
    { id: 'Pro/zai-org/GLM-4.7',           label: 'GLM-4.7',           maxOutput: 16_384,  maxContext: 128_000,  supportsThinking: true, thinkingProfile: 'sf_bool_no_effort', effortOptions: [] },
    { id: 'Qwen/Qwen3.6-35B-A3B',          label: 'Qwen3.6-35B-A3B',   maxOutput: 16_384,  maxContext: 128_000,  supportsThinking: true, thinkingProfile: 'sf_bool_no_effort', effortOptions: [] },
    { id: 'Qwen/Qwen3-8B',                 label: 'Qwen3-8B（免费）',   maxOutput: 8_192,   maxContext: 32_000,   supportsThinking: true, thinkingProfile: 'sf_bool_no_effort', effortOptions: [] },
    { id: 'THUDM/glm-4-9b-chat',           label: 'GLM-4-9B（免费）',   maxOutput: 8_192,   maxContext: 32_000,   supportsThinking: false, thinkingProfile: 'none', effortOptions: [] },
  ],
}

/** 内置模板：DeepSeek 官方 */
export const DEEPSEEK_PRESET: ProviderPreset = {
  key: 'deepseek',
  name: 'DeepSeek 官方',
  provider: 'deepseek',
  baseUrl: 'https://api.deepseek.com/v1',
  models: [
    { id: 'deepseek-v4-flash', label: 'V4 Flash', maxOutput: 384_000, maxContext: 1_000_000, supportsThinking: true, thinkingProfile: 'deepseek', effortOptions: ['high', 'max'] },
    // V4-Pro 与 Flash 同为 1M 上下文 / 384K 输出（官方参数，2026-08 核实）
    { id: 'deepseek-v4-pro',   label: 'V4 Pro',   maxOutput: 384_000, maxContext: 1_000_000, supportsThinking: true, thinkingProfile: 'deepseek', effortOptions: ['high', 'max'] },
  ],
}

/** 各供应商常见模型 ID（作为 datalist 建议项，按供应商过滤；非限定列表） */
export const COMMON_MODELS_BY_PROVIDER: Record<ApiProvider, string[]> = {
  siliconflow: COMMON_SF_MODELS,
  deepseek: DEEPSEEK_PRESET.models.map((m) => m.id),
  openai: [
    'gpt-4o', 'gpt-4o-mini', 'gpt-4.1', 'gpt-4.1-mini',
    'glm-5.1', 'glm-4.7', 'glm-4-air',
    'qwen3.5-max', 'qwen3-235b-a22b', 'qwen-turbo-latest',
    'kimi-k2', 'kimi-latest',
    'doubao-pro-32k', 'doubao-lite-4k',
    'llama-3.3-70b-versatile',
  ],
}

/** 由 settings 解析当前生效的 profile 与模型（渲染层与 API 层共用） */
export function resolveActiveProfile(settings: AppSettings): { profile?: ApiProfile; model?: ProfileModel } {
  const list = settings.apiProfiles || []
  const profile = list.find((p) => p.id === settings.activeProfileId) || list[0]
  if (!profile) return {}
  const model = profile.models.find((m) => m.id === profile.activeModelId) || profile.models[0]
  return { profile, model }
}

// ===== 供应商预设模板（与 electron/main.js PROFILE_TEMPLATES 保持一致）=====
export interface ProviderPreset {
  key: string
  name: string
  provider: ApiProvider
  baseUrl: string
  models: { id: string; label: string; maxOutput: number; maxContext: number; supportsThinking: boolean; thinkingProfile?: ThinkingProfile; effortOptions?: string[] }[]
}

/** 常用供应商模板：新建方案时一键预填 */
export const PROVIDER_PRESETS: ProviderPreset[] = [
  SILICONFLOW_PRESET,
  DEEPSEEK_PRESET,
  {
    key: 'zhipu',
    name: '智谱 AI（GLM）',
    provider: 'openai',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    models: [
      { id: 'glm-5.1', label: 'GLM-5.1', maxOutput: 16_384, maxContext: 128_000, supportsThinking: true, thinkingProfile: 'none', effortOptions: [] },
      { id: 'glm-4.7', label: 'GLM-4.7', maxOutput: 16_384, maxContext: 128_000, supportsThinking: true, thinkingProfile: 'none', effortOptions: [] },
      { id: 'glm-4-air', label: 'GLM-4-Air', maxOutput: 16_384, maxContext: 128_000, supportsThinking: true, thinkingProfile: 'none', effortOptions: [] },
    ],
  },
  {
    key: 'bailian',
    name: '阿里云百炼',
    provider: 'openai',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    models: [
      { id: 'qwen3.5-max', label: 'Qwen3.5-Max', maxOutput: 16_384, maxContext: 128_000, supportsThinking: true, thinkingProfile: 'none', effortOptions: [] },
      { id: 'qwen3-235b-a22b', label: 'Qwen3-235B-A22B', maxOutput: 16_384, maxContext: 128_000, supportsThinking: true, thinkingProfile: 'none', effortOptions: [] },
      { id: 'qwen-turbo-latest', label: 'Qwen-Turbo', maxOutput: 8_192, maxContext: 128_000, supportsThinking: false, thinkingProfile: 'none', effortOptions: [] },
    ],
  },
  {
    key: 'volcano',
    name: '火山方舟',
    provider: 'openai',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    models: [
      { id: 'doubao-pro-32k', label: 'Doubao-Pro-32K', maxOutput: 16_384, maxContext: 32_000, supportsThinking: false, thinkingProfile: 'none', effortOptions: [] },
      { id: 'doubao-lite-4k', label: 'Doubao-Lite-4K', maxOutput: 8_192, maxContext: 4_000, supportsThinking: false, thinkingProfile: 'none', effortOptions: [] },
    ],
  },
  {
    key: 'moonshot',
    name: 'Moonshot Kimi',
    provider: 'openai',
    baseUrl: 'https://api.moonshot.cn/v1',
    models: [
      { id: 'kimi-k2', label: 'Kimi K2', maxOutput: 16_384, maxContext: 128_000, supportsThinking: true, thinkingProfile: 'none', effortOptions: [] },
      { id: 'kimi-latest', label: 'Kimi Latest', maxOutput: 16_384, maxContext: 128_000, supportsThinking: true, thinkingProfile: 'none', effortOptions: [] },
    ],
  },
  {
    key: 'groq',
    name: 'Groq',
    provider: 'openai',
    baseUrl: 'https://api.groq.com/openai/v1',
    models: [
      { id: 'llama-3.3-70b-versatile', label: 'Llama 3.3 70B', maxOutput: 16_384, maxContext: 128_000, supportsThinking: false, thinkingProfile: 'none', effortOptions: [] },
      { id: 'qwen-qwq-32b', label: 'Qwen QWQ 32B', maxOutput: 16_384, maxContext: 128_000, supportsThinking: true, thinkingProfile: 'none', effortOptions: [] },
    ],
  },
  {
    key: 'ollama',
    name: '本地 Ollama',
    provider: 'openai',
    baseUrl: 'http://localhost:11434/v1',
    models: [],
  },
]

/** 新建方案时按供应商模板预填模型列表（无模板则给空列表，引导用户拉取） */
export function seedModelsFor(provider: ApiProvider, presetKey?: string): ProviderPreset['models'] {
  const preset = presetKey ? PROVIDER_PRESETS.find((p) => p.key === presetKey) : undefined
  if (preset) return preset.models.map((m) => ({ ...m, ...(m.thinkingProfile ? {} : inferThinkingProfile(provider, m.id)) }))
  if (provider === 'siliconflow') return SILICONFLOW_PRESET.models.map((m) => ({ ...m }))
  if (provider === 'deepseek') return DEEPSEEK_PRESET.models.map((m) => ({ ...m }))
  return []
}
