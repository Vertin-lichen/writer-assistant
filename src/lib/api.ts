import type { AgentRequestMessage, AppSettings, ApiProfile, ChatRequestMessage, ResponseMode, StreamChunk, ToolCall, ToolDefinition, CallOverrides, ThinkingProfile } from '@/types'
import { writeLog, hashPrompt } from './logBridge'
import { parseDsml } from './agent/dsmlParser'

function buildEndpoint(baseUrl: string): string {
  const base = (baseUrl || 'https://api.deepseek.com').replace(/\/+$/, '')
  if (base.endsWith('/chat/completions')) return base
  return base + '/chat/completions'
}

// ===== 供应商适配层 =====
/** 按思考协议构造 thinking 参数（与 types/index.ts ThinkingProfile 一一对应） */
function buildThinkingParamsByProfile(profile: ThinkingProfile, mode: ResponseMode, effort: 'high' | 'max'): Record<string, unknown> {
  if (mode === 'fast') return {}
  switch (profile) {
    // DeepSeek 官方 V4：thinking.type + reasoning_effort
    case 'deepseek':
      return { thinking: { type: 'enabled' }, reasoning_effort: mode === 'deep_think' ? 'max' : effort }
    // 硅基流动 DeepSeek-V4 系：enable_thinking 布尔 + reasoning_effort（high/max）
    case 'sf_bool':
      return { enable_thinking: true, reasoning_effort: mode === 'deep_think' ? 'max' : effort }
    // 硅基流动 GLM/Qwen3 系：仅 enable_thinking 布尔，无档位
    case 'sf_bool_no_effort':
      return { enable_thinking: true }
    // R1 恒思考 / 不支持思考 / openai 兼容默认：不发思考参数
    case 'none':
      return {}
  }
}

const PROVIDER_ADAPTERS: Record<ApiProfile['provider'], {
  defaultThinkingProfile: ThinkingProfile
  defaultEchoReasoning: boolean
}> = {
  deepseek: { defaultThinkingProfile: 'deepseek', defaultEchoReasoning: true },
  siliconflow: { defaultThinkingProfile: 'sf_bool', defaultEchoReasoning: true },
  // 纯 OpenAI 兼容：不发送思考参数；工具轮次不回传 reasoning_content（多数网关会 400）
  openai: { defaultThinkingProfile: 'none', defaultEchoReasoning: false },
}

/** 失败是否值得切换下一方案（网络 / 鉴权 / 限流 / 服务端错误） */
function isRetryableError(err: unknown): boolean {
  if (!(err instanceof Error)) return false
  const m = err.message
  return /网络|fetch|ECONN|ERR_|Failed to fetch|network/i.test(m)
    || /401|429|5\d\d/.test(m)
}

interface FailoverCandidate {
  name: string
  profile?: ApiProfile
}

/** 候选队列：active 优先，其余按 failoverEnabled 过滤；无方案时兜底旧字段（阶段一/旧数据兼容） */
function buildFailoverQueue(settings: AppSettings): FailoverCandidate[] {
  const list = settings.apiProfiles || []
  const active = list.find((p) => p.id === settings.activeProfileId) || list[0]
  if (!active) return [{ name: '默认', profile: undefined }]
  const rest = list.filter((p) => p !== active && p.failoverEnabled !== false)
  return [{ name: active.name, profile: active }, ...rest.map((p) => ({ name: p.name, profile: p }))]
}

/** 候选方案的连接字段：有 profile 用 profile 自身，无则回退 settings */
function resolveCandidate(cand: FailoverCandidate, settings: AppSettings) {
  const provider = cand.profile?.provider ?? 'deepseek'
  const modelId = cand.profile?.activeModelId || settings.model
  const modelProfile = cand.profile?.models?.find((m) => m.id === modelId)
  return {
    baseUrl: cand.profile?.baseUrl ?? settings.baseUrl,
    apiKey: cand.profile?.apiKey ?? settings.apiKey,
    model: modelId,
    provider,
    // 思考协议：模型显式标记优先，缺省按 provider 推断
    thinkingProfile: modelProfile?.thinkingProfile ?? PROVIDER_ADAPTERS[provider].defaultThinkingProfile,
    echoReasoning: cand.profile?.echoReasoningContent ?? PROVIDER_ADAPTERS[provider].defaultEchoReasoning,
    profileId: cand.profile?.id,
  }
}

export interface StreamOptions {
  documentContext?: string
  signal?: AbortSignal
  tools?: ToolDefinition[]
  toolChoice?: 'auto' | 'none'
  overrides?: CallOverrides
  systemPrompt?: string
  /** 用于日志埋点：当前创作会话 ID */
  _sessionId?: string
  /** 用于日志埋点：调用场景 */
  _mode?: 'writing' | 'instruction' | 'summary' | 'updater' | 'backfill'
  /** 用于日志埋点：关联 novelId */
  _novelId?: string
}

/** 对单个候选方案发流式请求并产出 chunk（failover 内层） */
async function* streamOnce(
  cand: FailoverCandidate,
  settings: AppSettings,
  messages: AgentRequestMessage[],
  options: StreamOptions,
): AsyncGenerator<StreamChunk & { toolCalls?: ToolCall[] }> {
  const { baseUrl, apiKey, model, provider, thinkingProfile, echoReasoning, profileId } = resolveCandidate(cand, settings)
  const mode = options.overrides?.responseMode ?? settings.responseMode
  const systemContent = options.systemPrompt
    ?? (options.documentContext
      ? `${settings.systemPrompt}\n\n以下是用户提供的参考文档内容：\n${options.documentContext}`
      : settings.systemPrompt)

  const allMessages: ChatRequestMessage[] = [
    { role: 'system', content: systemContent },
    ...messages.map((m) => {
      if (m.role === 'tool') {
        return { role: 'tool', content: m.content || '', tool_call_id: m.tool_call_id } as ChatRequestMessage
      }
      if (m.role === 'assistant' && m.tool_calls) {
        const out: ChatRequestMessage = {
          role: 'assistant',
          content: m.content,
          tool_calls: m.tool_calls,
        }
        // 思考模式军规：DeepSeek 系工具轮次必须回传思维链，否则第二轮起 400；
        // 纯 OpenAI 兼容网关（openai provider 或 echoReasoningContent=false）不回传
        if (echoReasoning && m.reasoning_content) out.reasoning_content = m.reasoning_content
        return out
      }
      return { role: m.role, content: m.content || '' } as ChatRequestMessage
    }),
  ]

  const body: Record<string, unknown> = {
    model: model || 'deepseek-ai/DeepSeek-V4-Flash',
    messages: allMessages,
    max_tokens: options.overrides?.maxTokens ?? settings.maxTokens,
    stream: true,
    stream_options: { include_usage: true },
  }

  if (mode === 'fast') {
    body.temperature = options.overrides?.temperature ?? settings.temperature
  }
  Object.assign(body, buildThinkingParamsByProfile(thinkingProfile, mode, options.overrides?.reasoningEffort ?? settings.reasoningEffort))

  const fmt = options.overrides?.responseFormat ?? settings.responseFormat
  if (fmt === 'json_object') body.response_format = { type: 'json_object' }

  if (options.tools?.length) {
    body.tools = options.tools
    body.tool_choice = options.toolChoice ?? 'auto'
  }

  const url = buildEndpoint(baseUrl)
  const startTime = Date.now()
  let totalContent = ''
  let totalReasoning = ''
  let lastUsage: StreamChunk['usage'] | undefined
  let firstTokenTime: number | null = null

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
      },
      body: JSON.stringify(body),
      signal: options.signal,
    })

    if (!response.ok) {
      const errText = await response.text()
      throw new Error(`API 请求失败 (${response.status}): ${errText}`)
    }

    if (!response.body) throw new Error('响应体为空')

    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''

    const toolCallsAcc = new Map<number, ToolCall>()

    while (true) {
      const { done, value } = await reader.read()
      if (done) {
        // DSML 兜底：若 API 没有发出结构化 tool_calls，但 content 里含 DSML 标记，则解析
        if (toolCallsAcc.size === 0 && totalContent) {
          const parsed = parseDsml(totalContent)
          if (parsed && parsed.toolCalls.length > 0) {
            // 用剥离后的 content 覆盖之前回流的 DSML 文本
            totalContent = parsed.stripped
            yield { content: parsed.stripped, reasoningContent: '', firstTokenMs: firstTokenTime ? firstTokenTime - startTime : undefined }
            // 再发一次带 toolCalls 的 chunk
            yield { content: '', reasoningContent: '', toolCalls: parsed.toolCalls, firstTokenMs: firstTokenTime ? firstTokenTime - startTime : undefined }
            console.warn('[dsml] recovered', parsed.toolCalls.length, 'tool calls from content')
          } else if (parsed?.malformed) {
            console.error('[dsml] malformed DSML detected, raw:', totalContent.slice(0, 500))
          }
        }
        if (toolCallsAcc.size > 0) {
          yield { content: '', reasoningContent: '', toolCalls: [...toolCallsAcc.values()], firstTokenMs: firstTokenTime ? firstTokenTime - startTime : undefined }
        }
        break
      }
      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split('\n')
      buffer = lines.pop() || ''

      for (const line of lines) {
        const trimmed = line.trim()
        if (!trimmed || trimmed.startsWith(':')) continue
        if (!trimmed.startsWith('data:')) continue

        const data = trimmed.slice(5).trim()
        if (data === '[DONE]') {
          // DSML 兜底（同上 done 分支）
          if (toolCallsAcc.size === 0 && totalContent) {
            const parsed = parseDsml(totalContent)
            if (parsed && parsed.toolCalls.length > 0) {
              totalContent = parsed.stripped
              yield { content: parsed.stripped, reasoningContent: '', firstTokenMs: firstTokenTime ? firstTokenTime - startTime : undefined }
              yield { content: '', reasoningContent: '', toolCalls: parsed.toolCalls, firstTokenMs: firstTokenTime ? firstTokenTime - startTime : undefined }
              console.warn('[dsml] recovered', parsed.toolCalls.length, 'tool calls from content')
            } else if (parsed?.malformed) {
              console.error('[dsml] malformed DSML detected, raw:', totalContent.slice(0, 500))
            }
          }
          if (toolCallsAcc.size > 0) {
            yield { content: '', reasoningContent: '', toolCalls: [...toolCallsAcc.values()], firstTokenMs: firstTokenTime ? firstTokenTime - startTime : undefined }
          }
          return
        }

        try {
          const chunk = JSON.parse(data)
          const delta = chunk.choices?.[0]?.delta

          const usage = chunk.usage
            ? {
                promptTokens: chunk.usage.prompt_tokens,
                completionTokens: chunk.usage.completion_tokens,
                totalTokens: chunk.usage.total_tokens,
                reasoningTokens: chunk.usage.completion_tokens_details?.reasoning_tokens,
              }
            : undefined

          if (usage) lastUsage = usage
          if (delta?.content) {
            totalContent += delta.content
            if (firstTokenTime === null) firstTokenTime = Date.now()
          }
          if (delta?.reasoning_content) {
            totalReasoning += delta.reasoning_content
            if (firstTokenTime === null) firstTokenTime = Date.now()
          }

          let hasToolCallUpdate = false
          if (delta?.tool_calls) {
            for (const tc of delta.tool_calls) {
              const idx = tc.index as number
              const acc = toolCallsAcc.get(idx) ?? { id: '', type: 'function', function: { name: '', arguments: '' } }
              if (tc.id) { acc.id = tc.id; hasToolCallUpdate = true }
              if (tc.function?.name) { acc.function.name += tc.function.name; hasToolCallUpdate = true }
              if (tc.function?.arguments) { acc.function.arguments += tc.function.arguments; hasToolCallUpdate = true }
              toolCallsAcc.set(idx, acc)
            }
          }

          if (delta || usage) {
            yield {
              content: delta?.content || '',
              reasoningContent: delta?.reasoning_content || '',
              usage,
              toolCalls: hasToolCallUpdate ? [...toolCallsAcc.values()] : undefined,
              firstTokenMs: firstTokenTime ? firstTokenTime - startTime : undefined,
            }
          }
        } catch {
          // skip unparseable lines
        }
      }
    }
  } finally {
    // 写 agent_call 日志（fire-and-forget）
    try {
      writeLog({
        type: 'agent_call',
        sessionId: options._sessionId || 'unknown',
        novelId: options._novelId,
        model: model || settings.model,
        profileId,
        mode: options._mode,
        systemPromptHash: hashPrompt(systemContent),
        messageCount: messages.length,
        responseLength: totalContent.length,
        reasoningLength: totalReasoning.length,
        usage: lastUsage ? {
          promptTokens: lastUsage.promptTokens || 0,
          completionTokens: lastUsage.completionTokens || 0,
          reasoningTokens: lastUsage.reasoningTokens || 0,
          totalTokens: lastUsage.totalTokens || 0,
        } : undefined,
        durationMs: Date.now() - startTime,
      })
    } catch {}
  }
}

/** 流式对话：按候选方案依次尝试（仅连接阶段失败 / 401 / 429 / 5xx 触发切换） */
export async function* streamChat(
  settings: AppSettings,
  messages: AgentRequestMessage[],
  options: StreamOptions = {},
): AsyncGenerator<StreamChunk & { toolCalls?: ToolCall[] }> {
  const candidates = buildFailoverQueue(settings)
  let lastError: Error | null = null
  for (let i = 0; i < candidates.length; i++) {
    const cand = candidates[i]
    let yieldedAny = false
    try {
      for await (const chunk of streamOnce(cand, settings, messages, options)) {
        yieldedAny = true
        yield chunk
      }
      return
    } catch (err) {
      lastError = err as Error
      // 流中途失败（已产出 chunk）不切换：切换会把已产出内容与新内容拼接重复；
      // 最后一个候选失败则直接抛出
      const canFailover = settings.autoFailover
        && !yieldedAny
        && i < candidates.length - 1
        && isRetryableError(err)
      if (!canFailover) throw err
      console.warn(`[failover] 方案 ${cand.name} 请求失败，尝试下一方案:`, (err as Error).message)
    }
  }
  throw lastError || new Error('API 请求失败')
}

/** 对单个候选方案发非流式请求（failover 内层） */
async function chatOnce(
  cand: FailoverCandidate,
  settings: AppSettings,
  messages: AgentRequestMessage[],
  options: StreamOptions,
): Promise<{ content: string; reasoningContent?: string; usage?: { promptTokens: number; completionTokens: number; totalTokens: number } }> {
  const { baseUrl, apiKey, model, provider, thinkingProfile, echoReasoning, profileId } = resolveCandidate(cand, settings)
  const mode = options.overrides?.responseMode ?? settings.responseMode
  const systemContent = options.systemPrompt
    ?? (options.documentContext
      ? `${settings.systemPrompt}\n\n以下是用户提供的参考文档内容：\n${options.documentContext}`
      : settings.systemPrompt)

  const allMessages: ChatRequestMessage[] = [
    { role: 'system', content: systemContent },
    ...messages.map((m) => {
      if (m.role === 'tool') {
        return { role: 'tool', content: m.content || '', tool_call_id: m.tool_call_id } as ChatRequestMessage
      }
      if (m.role === 'assistant' && m.tool_calls) {
        const out: ChatRequestMessage = {
          role: 'assistant',
          content: m.content,
          tool_calls: m.tool_calls,
        }
        if (echoReasoning && m.reasoning_content) out.reasoning_content = m.reasoning_content
        return out
      }
      return { role: m.role, content: m.content || '' } as ChatRequestMessage
    }),
  ]

  const body: Record<string, unknown> = {
    model: model || 'deepseek-ai/DeepSeek-V4-Flash',
    messages: allMessages,
    max_tokens: options.overrides?.maxTokens ?? settings.maxTokens,
    stream: false,
  }

  if (mode === 'fast') {
    body.temperature = options.overrides?.temperature ?? settings.temperature
  }
  Object.assign(body, buildThinkingParamsByProfile(thinkingProfile, mode, options.overrides?.reasoningEffort ?? settings.reasoningEffort))

  const fmt = options.overrides?.responseFormat ?? settings.responseFormat
  if (fmt === 'json_object') body.response_format = { type: 'json_object' }

  const url = buildEndpoint(baseUrl)
  const startTime = Date.now()

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  })

  if (!response.ok) {
    const errText = await response.text()
    throw new Error(`API 请求失败 (${response.status}): ${errText}`)
  }

  const data = await response.json()
  const msg = data.choices?.[0]?.message
  const usage = data.usage
    ? {
        promptTokens: data.usage.prompt_tokens,
        completionTokens: data.usage.completion_tokens,
        totalTokens: data.usage.total_tokens,
        reasoningTokens: data.usage.completion_tokens_details?.reasoning_tokens,
      }
    : undefined

  // 写 agent_call 日志
  try {
    writeLog({
      type: 'agent_call',
      sessionId: options._sessionId || 'unknown',
      novelId: options._novelId,
      model: model || settings.model,
      profileId,
      mode: options._mode,
      systemPromptHash: hashPrompt(systemContent),
      messageCount: messages.length,
      responseLength: (msg?.content || '').length,
      reasoningLength: (msg?.reasoning_content || '').length,
      usage: usage ? {
        promptTokens: usage.promptTokens,
        completionTokens: usage.completionTokens,
        reasoningTokens: usage.reasoningTokens || 0,
        totalTokens: usage.totalTokens,
      } : undefined,
      durationMs: Date.now() - startTime,
    })
  } catch {}

  return {
    content: msg?.content || '',
    reasoningContent: msg?.reasoning_content,
    usage,
  }
}

/** 非流式对话：失败按 failover 规则切换下一方案 */
export async function chat(
  settings: AppSettings,
  messages: AgentRequestMessage[],
  options: StreamOptions = {},
): Promise<{ content: string; reasoningContent?: string; usage?: { promptTokens: number; completionTokens: number; totalTokens: number } }> {
  const candidates = buildFailoverQueue(settings)
  let lastError: Error | null = null
  for (let i = 0; i < candidates.length; i++) {
    const cand = candidates[i]
    try {
      return await chatOnce(cand, settings, messages, options)
    } catch (err) {
      lastError = err as Error
      const canFailover = settings.autoFailover && i < candidates.length - 1 && isRetryableError(err)
      if (!canFailover) throw err
      console.warn(`[failover] 方案 ${cand.name} 请求失败，尝试下一方案:`, (err as Error).message)
    }
  }
  throw lastError || new Error('API 请求失败')
}
