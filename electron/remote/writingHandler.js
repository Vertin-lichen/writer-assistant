/**
 * 创作模式端点（POST /api/writing）
 *
 * 实现桌面端 runWritingLoop 的等价逻辑：
 * 1. 组装上下文（卷总结 + 章节索引 + 命中卡片 + 近期正文）
 * 2. 调 LLM API（带 tools 参数）
 * 3. 流式返回 content/reasoning
 * 4. 工具循环：解析 tool_calls → 执行工具 → 结果回传 → 继续生成
 * 5. 章节落库（add_chapter 工具自动调 chapters.js 纯函数）
 */

const { store, generateId } = require('../store')
const { addChapter, updateChapter, listChapters, readContent } = require('../repo/chapters')
const { listStoryCards, createStoryCard, updateStoryCard } = require('../repo/storyCards')
const { createSession, saveSession, loadSession } = require('../repo/sessions')
const { EventType, SeqCounter, createEvent, serializeEvent } = require('./wsProtocol')

const MAX_TOOL_ROUNDS = 10
const TOOL_RESULT_MAX_CHARS = 30000

// ===== 连接信息（从 server.js 复制，避免循环依赖）=====

function resolveConnection() {
  const s = store.get('settings', {})
  const profiles = s.apiProfiles || []
  const active = profiles.find((p) => p.id === s.activeProfileId) || profiles[0]
  if (!active) {
    return {
      baseUrl: s.baseUrl || 'https://api.deepseek.com/v1',
      apiKey: s.apiKey,
      model: s.model || 'deepseek-v4-flash',
      provider: 'deepseek',
      systemPrompt: s.systemPrompt || '你是一个有帮助的AI助手。',
    }
  }
  return {
    baseUrl: active.baseUrl,
    apiKey: active.apiKey,
    model: active.activeModelId || s.model,
    provider: active.provider,
    systemPrompt: s.systemPrompt || '你是一个有帮助的AI助手。',
  }
}

function buildThinkingParams(provider, model, mode) {
  if (mode === 'fast') return {}
  if (provider === 'deepseek') return { thinking: { type: 'enabled' }, reasoning_effort: mode === 'deep_think' ? 'max' : 'high' }
  if (provider === 'siliconflow') {
    if (/DeepSeek-V4/i.test(model)) return { enable_thinking: true, reasoning_effort: mode === 'deep_think' ? 'max' : 'high' }
    if (/GLM|Qwen/i.test(model)) return { enable_thinking: true }
    return {}
  }
  return {}
}

// ===== 上下文组装（简化版 contextAssembler）=====

function assembleWritingPrompt(workspace, novel, chapters, cards, arcs, mode) {
  const p = workspace?.policies || {}
  const recentWindow = p.recentSummaryWindow || 10
  const fullTextChapters = p.fullTextChapters || 1

  // 卷总结
  const arcText = arcs
    .sort((a, b) => a.fromChapter - b.fromChapter)
    .map((a) => `【第${a.fromChapter}-${a.toChapter}章 卷总结】${a.content}`)
    .join('\n')

  // 章节索引
  const indexText = chapters
    .map((c) => `第${c.chapterNumber}章《${c.title}》${c.summary ? '：' + c.summary : ''}`)
    .join('\n')

  // 最近章节摘要
  const recentSummaries = chapters
    .filter((c) => c.summary)
    .slice(-recentWindow)
    .map((c) => `第${c.chapterNumber}章《${c.title}》：${c.summary}`)
    .join('\n')

  // 近期正文
  let fullText = ''
  if (fullTextChapters > 0 && chapters.length > 0) {
    const recent = chapters.slice(-fullTextChapters)
    fullText = recent
      .map((c) => `【第${c.chapterNumber}章《${c.title}》全文】\n${readContent(c.novelId, c.id)}`)
      .join('\n\n')
  }

  // 卡片（全部注入，简化版不做命中匹配）
  const cardsText = cards
    .map((c) => {
      const typeLabel = { character: '角色', scene: '场景', setting: '设定', timeline: '时间线', item: '物品' }[c.type] || c.type
      return `【${typeLabel}·${c.name}】（别名：${c.aliases || '无'}）${c.content}`
    })
    .join('\n')

  const modeGuide = mode === 'writing'
    ? '你正在写作模式。用户会给你章节大纲或创作指令，你需要生成高质量的小说正文。生成完成后请调用 add_chapter 工具将正文保存为新章节。保持文风连贯，注意设定卡片中的人物性格和关系。'
    : '你正在指令模式。用户会给你设定维护指令（如创建/更新卡片、修改章节摘要等）。请按要求调用相应工具完成操作。'

  return [
    `你是专业的小说创作AI助手。当前正在创作的小说：《${novel?.title || '未命名'}》`,
    modeGuide,
    arcText && `# 故事主线\n${arcText}`,
    indexText && `# 章节索引\n${indexText}`,
    recentSummaries && `# 最近章节摘要\n${recentSummaries}`,
    cardsText && `# 设定卡片\n${cardsText}`,
    fullText && `# 近期正文（保持文风连贯）\n${fullText}`,
  ].filter(Boolean).join('\n\n')
}

// ===== 工具定义 =====

const WRITING_TOOLS = [
  // 只读工具
  {
    type: 'function',
    function: {
      name: 'get_outline',
      description: '获取故事主线：卷总结列表 + 全章节索引（章号/标题/摘要）',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_chapter',
      description: '读取指定章节的完整正文',
      parameters: {
        type: 'object',
        properties: { chapter: { type: 'integer', description: '章节号，从 1 开始' } },
        required: ['chapter'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_card',
      description: '按名字或别名读取一张设定卡片的完整内容',
      parameters: {
        type: 'object',
        properties: { name: { type: 'string', description: '卡片名或别名' } },
        required: ['name'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_cards',
      description: '列出卡片目录（名称/类型/别名），可按类型过滤',
      parameters: {
        type: 'object',
        properties: {
          type: { type: 'string', enum: ['character', 'scene', 'setting', 'timeline', 'item'] },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_story',
      description: '在全部章节正文中检索关键词，返回命中章节与上下文片段',
      parameters: {
        type: 'object',
        properties: { keyword: { type: 'string' } },
        required: ['keyword'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_inspirations',
      description: '列出灵感笔记目录（标题/标签/更新时间）',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_inspiration',
      description: '按标题或标签读取一条灵感笔记的完整内容',
      parameters: {
        type: 'object',
        properties: { keyword: { type: 'string', description: '灵感标题或标签' } },
        required: ['keyword'],
      },
    },
  },
  // 写入工具
  {
    type: 'function',
    function: {
      name: 'add_chapter',
      description: '将生成的小说正文保存为新章节。生成完正文后必须调用此工具落库',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: '章节标题' },
          content: { type: 'string', description: '章节正文全文' },
          summary: { type: 'string', description: '章节摘要（150字以内）' },
        },
        required: ['title', 'content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'update_chapter',
      description: '更新已有章节的正文或摘要',
      parameters: {
        type: 'object',
        properties: {
          chapter: { type: 'integer', description: '章节号' },
          title: { type: 'string' },
          content: { type: 'string', description: '新正文全文' },
          summary: { type: 'string' },
        },
        required: ['chapter'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'create_card',
      description: '创建一张新的故事卡片（角色/场景/设定/时间线/物品）',
      parameters: {
        type: 'object',
        properties: {
          type: { type: 'string', enum: ['character', 'scene', 'setting', 'timeline', 'item'] },
          name: { type: 'string', description: '卡片名称' },
          aliases: { type: 'string', description: '别名，逗号分隔' },
          content: { type: 'object', description: '卡片内容 JSON', additionalProperties: true },
          note: { type: 'string', description: '创建原因' },
        },
        required: ['type', 'name', 'content', 'note'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'update_card',
      description: '更新已有故事卡片的内容（深合并 JSON patch）',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: '卡片名称或别名' },
          patch: { type: 'object', description: '要更新的字段（深合并）', additionalProperties: true },
          aliases_add: { type: 'string', description: '要追加的别名，逗号分隔' },
          note: { type: 'string', description: '变更原因' },
        },
        required: ['name', 'patch', 'note'],
      },
    },
  },
]

// ===== 工具执行器 =====

function executeWritingTool(name, args, workspaceId, novelId) {
  let result

  switch (name) {
    case 'get_outline': {
      const arcs = store.get('arcSummaries', []).filter((a) => a.novelId === novelId)
        .sort((a, b) => a.fromChapter - b.fromChapter)
      const chs = listChapters(novelId)
      const arcText = arcs.map((a) => `【${a.fromChapter}-${a.toChapter}章】${a.content}`).join('\n') || '（暂无卷总结）'
      const index = chs.map((c) => `第${c.chapterNumber}章《${c.title}》${c.summary ? '：' + c.summary : ''}`).join('\n')
      result = `# 卷总结\n${arcText}\n\n# 章节索引\n${index}`
      break
    }

    case 'read_chapter': {
      const chs = listChapters(novelId)
      const ch = chs.find((c) => c.chapterNumber === Number(args.chapter))
      if (!ch) { result = `（第${args.chapter}章不存在）`; break }
      const content = readContent(ch.novelId, ch.id)
      result = `# 第${ch.chapterNumber}章《${ch.title}》\n\n${content}`
      break
    }

    case 'read_card': {
      const cards = store.get('storyCards', []).filter((c) => c.workspaceId === workspaceId)
      const card = cards.find((c) => c.name === args.name || c.aliases.split(',').map((s) => s.trim()).includes(args.name))
      result = card ? `【${card.type}·${card.name}】\n${card.content}` : `（未找到卡片：${args.name}）`
      break
    }

    case 'list_cards': {
      const cards = store.get('storyCards', []).filter((c) => c.workspaceId === workspaceId && (!args.type || c.type === args.type))
      result = cards.length ? cards.map((c) => `【${c.type}】${c.name}（${c.aliases}）`).join('\n') : '（暂无卡片）'
      break
    }

    case 'search_story': {
      const chs = listChapters(novelId)
      const kw = String(args.keyword || '')
      const hits = chs.map((c) => {
        const content = readContent(c.novelId, c.id)
        const idx = content.indexOf(kw)
        if (idx === -1) return null
        const snippet = `…${content.slice(Math.max(0, idx - 60), idx + kw.length + 60)}…`
        return `第${c.chapterNumber}章《${c.title}》：${snippet}`
      }).filter(Boolean)
      result = hits.length ? hits.join('\n') : '（无结果）'
      break
    }

    case 'list_inspirations': {
      const notes = store.get('inspirations', []).filter((n) => n.workspaceId === workspaceId)
      result = notes.length
        ? notes.sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || b.updatedAt - a.updatedAt)
            .map((n) => `${n.pinned ? '[置顶] ' : ''}《${n.title}》${n.tags ? `（标签：${n.tags}）` : ''}`).join('\n')
        : '（暂无灵感笔记）'
      break
    }

    case 'read_inspiration': {
      const notes = store.get('inspirations', []).filter((n) => n.workspaceId === workspaceId)
      const kw = String(args.keyword || '').trim()
      const hit = kw
        ? notes.find((n) => n.title === kw || (n.tags || '').split(',').map((s) => s.trim()).includes(kw)) || notes.find((n) => n.title.includes(kw))
        : notes[0]
      if (!hit) { result = `（未找到与「${kw}」匹配的灵感笔记）`; break }
      const content = readContent(hit.novelId, hit.id) || '（空）'
      result = `【灵感笔记·《${hit.title}》】${hit.tags ? `（标签：${hit.tags}）` : ''}\n${content}`
      break
    }

    case 'add_chapter': {
      const chapter = addChapter(novelId, String(args.title || ''), String(args.content || ''))
      if (args.summary) updateChapter(chapter.id, { summary: String(args.summary) })
      result = JSON.stringify({ success: true, chapterId: chapter.id, chapterNumber: chapter.chapterNumber, title: chapter.title })
      break
    }

    case 'update_chapter': {
      const chs = listChapters(novelId)
      const ch = chs.find((c) => c.chapterNumber === Number(args.chapter))
      if (!ch) { result = JSON.stringify({ error: `第${args.chapter}章不存在` }); break }
      const updates = {}
      if (args.title) updates.title = String(args.title)
      if (args.content) updates.content = String(args.content)
      if (args.summary) updates.summary = String(args.summary)
      updateChapter(ch.id, updates)
      result = JSON.stringify({ success: true, chapterId: ch.id })
      break
    }

    case 'create_card': {
      const card = createStoryCard({
        workspaceId,
        type: args.type,
        name: String(args.name),
        aliases: String(args.aliases || ''),
        content: JSON.stringify(args.content || {}),
      }, { changeNote: String(args.note || 'AI 创建'), chapterNumber: null })
      result = JSON.stringify({ success: true, cardId: card.id, name: card.name })
      break
    }

    case 'update_card': {
      const cards = store.get('storyCards', []).filter((c) => c.workspaceId === workspaceId)
      const card = cards.find((c) => c.name === args.name || c.aliases.split(',').map((s) => s.trim()).includes(args.name))
      if (!card) { result = JSON.stringify({ error: `未找到卡片：${args.name}` }); break }
      const updates = { content: JSON.stringify(args.patch) }
      if (args.aliases_add) {
        const existing = card.aliases ? card.aliases.split(',').map((s) => s.trim()) : []
        const newAliases = String(args.aliases_add).split(',').map((s) => s.trim())
        updates.aliases = [...new Set([...existing, ...newAliases])].join(',')
      }
      updateStoryCard(card.id, updates, { changeNote: String(args.note || 'AI 更新'), chapterNumber: null })
      result = JSON.stringify({ success: true, cardId: card.id })
      break
    }

    default:
      result = `错误：未知工具 ${name}`
  }

  if (result.length > TOOL_RESULT_MAX_CHARS) {
    return result.slice(0, TOOL_RESULT_MAX_CHARS) + '\n\n[内容过长已截断]'
  }
  return result
}

// ===== 创作处理主函数 =====

async function handleWriting(req, res, body) {
  const text = String(body.text || '').trim()
  const novelId = String(body.novelId || '')
  const workspaceId = String(body.workspaceId || '')
  const mode = body.mode || 'writing'

  if (!text) return res.writeHead(400).end(JSON.stringify({ error: '消息不能为空' }))
  if (!novelId) return res.writeHead(400).end(JSON.stringify({ error: '缺少 novelId' }))

  const conn = resolveConnection()
  if (!conn.apiKey) return res.writeHead(500).end(JSON.stringify({ error: '未配置 API Key' }))

  // 组装上下文
  const novel = store.get('novels', []).find((n) => n.id === novelId)
  const ws = store.get('workspaces', []).find((w) => w.id === workspaceId) || { id: workspaceId, policies: {} }
  const chapters = listChapters(novelId)
  const cards = listStoryCards(workspaceId)
  const arcs = store.get('arcSummaries', []).filter((a) => a.novelId === novelId)
  const systemPrompt = assembleWritingPrompt(ws, novel, chapters, cards, arcs, mode)

  // SSE 响应
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
    'Access-Control-Allow-Origin': '*',
  })

  const sessionId = `writing_${Date.now()}`
  const seq = new SeqCounter()
  const send = (type, data) => {
    res.write(`data: ${serializeEvent(createEvent(type, sessionId, data, seq.next()))}\n\n`)
  }

  send(EventType.STATUS, { code: 'connected', message: '已连接电脑端创作模式' })

  // ===== 会话持久化：复用桌面端 writingSessions（创作模式聊天记录共享）=====
  // 关键修复：之前误把创作记录写进了聊天页的 conversations/messages 池，
  // 导致手机端创作历史出现在「聊天页面」，且无法与桌面端创作模式同步。
  const now0 = Date.now()
  let wSessionId = body.sessionId
  let session
  if (wSessionId) session = loadSession(wSessionId)
  if (!session) {
    session = createSession({
      novelId,
      workspaceId: workspaceId || 'ws_default',
      title: text.slice(0, 30) + (text.length > 30 ? '...' : ''),
      type: mode === 'instruction' ? 'instruction' : 'writing',
    })
    wSessionId = session.id
  }
  session.messages = session.messages || []

  // 保存用户消息
  session.messages.push({
    id: generateId(),
    role: 'user',
    kind: mode === 'instruction' ? 'instruction_result' : 'outline',
    content: text,
    timestamp: now0,
  })
  session.savedAt = now0
  saveSession(session)

  // 构造 LLM 消息：system + 历史（agentHistory，与桌面端对齐）+ 当前用户输入
  // 历史取自 writing session 中除「刚追加的这条用户消息」外的全部消息
  const agentHistory = []
  for (const m of session.messages.slice(0, -1)) {
    if (m.role === 'user') {
      agentHistory.push({ role: 'user', content: m.content || '' })
    } else if (m.role === 'assistant') {
      if (m.toolCalls && m.toolCalls.length > 0) {
        agentHistory.push({
          role: 'assistant',
          content: m.content || null,
          tool_calls: m.toolCalls.map((t) => ({
            id: t.id,
            type: 'function',
            function: {
              name: t.name,
              arguments: typeof t.args === 'string' ? t.args : JSON.stringify(t.args || {}),
            },
          })),
          reasoning_content: m.reasoning,
        })
        for (const t of m.toolCalls) {
          const r = t.result && t.result.length > 1500 ? t.result.slice(0, 1500) + '\n...（已截断）' : (t.result || '')
          agentHistory.push({ role: 'tool', tool_call_id: t.id, content: r })
        }
      } else {
        agentHistory.push({ role: 'assistant', content: m.content || '', reasoning_content: m.reasoning })
      }
    }
  }

  const messages = [
    { role: 'system', content: systemPrompt },
    ...agentHistory,
    { role: 'user', content: text },
  ]

  const url = (conn.baseUrl || '').replace(/\/+$/, '') + '/chat/completions'
  const thinkingParams = buildThinkingParams(conn.provider, conn.model, mode === 'writing' ? 'deep_think' : 'fast')

  let finalContent = ''
  let fullReasoning = ''
  const collectedToolCalls = []
  let chapterId
  let chapterTitle

  // 工具循环
  for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
    const isLastRound = round === MAX_TOOL_ROUNDS

    const requestBody = {
      model: conn.model,
      messages,
      max_tokens: store.get('settings', {}).maxTokens || 4096,
      stream: true,
      stream_options: { include_usage: true },
      tools: WRITING_TOOLS,
      tool_choice: isLastRound ? 'none' : 'auto',
      ...thinkingParams,
    }

    let content = ''
    let reasoning = ''
    const toolCallsAcc = new Map()

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${conn.apiKey}`,
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
        },
        body: JSON.stringify(requestBody),
      })

      if (!response.ok) {
        const errText = await response.text()
        send(EventType.ERROR, { message: `API 请求失败 (${response.status}): ${errText.slice(0, 500)}` })
        break
      }

      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''

      while (true) {
        const { done, value } = await reader.read()
        if (done) break

        buffer += decoder.decode(value, { stream: true })
        const lines = buffer.split('\n')
        buffer = lines.pop() || ''

        for (const line of lines) {
          const trimmed = line.trim()
          if (!trimmed || !trimmed.startsWith('data:')) continue
          const data = trimmed.slice(5).trim()
          if (data === '[DONE]') continue

          try {
            const chunk = JSON.parse(data)
            const delta = chunk.choices?.[0]?.delta

            if (delta?.content) {
              content += delta.content
              send(EventType.CHAT_CHUNK, { content: delta.content })
            }
            if (delta?.reasoning_content) {
              reasoning += delta.reasoning_content
              fullReasoning += delta.reasoning_content
              send(EventType.REASONING_CHUNK, { content: delta.reasoning_content })
            }
            if (delta?.tool_calls) {
              for (const tc of delta.tool_calls) {
                const idx = tc.index || 0
                const acc = toolCallsAcc.get(idx) || { id: '', type: 'function', function: { name: '', arguments: '' } }
                if (tc.id) acc.id = tc.id
                if (tc.function?.name) acc.function.name += tc.function.name
                if (tc.function?.arguments) acc.function.arguments += tc.function.arguments
                toolCallsAcc.set(idx, acc)
              }
            }
          } catch {}
        }
      }
    } catch (err) {
      send(EventType.ERROR, { message: err.message || '请求失败' })
      break
    }

    finalContent = content

    // 无工具调用 → 结束
    if (toolCallsAcc.size === 0) {
      break
    }

    // 推 assistant 消息
    const toolCalls = [...toolCallsAcc.values()]
    messages.push({
      role: 'assistant',
      content: content || null,
      tool_calls: toolCalls,
      reasoning_content: reasoning || undefined,
    })

    // 执行工具
    for (const call of toolCalls) {
      let args = {}
      try { args = JSON.parse(call.function.arguments || '{}') } catch {}

      send(EventType.TOOL_CALL, { name: call.function.name, args, callId: call.id })

      const result = executeWritingTool(call.function.name, args, workspaceId, novelId)

      send(EventType.TOOL_RESULT, { name: call.function.name, result, callId: call.id })

      // 累积展示用工具调用（持久化到 writing session）
      collectedToolCalls.push({ id: call.id, name: call.function.name, args, result })

      // 如果是 add_chapter，推 chapter_created 事件并记录章节
      if (call.function.name === 'add_chapter') {
        try {
          const parsed = JSON.parse(result)
          if (parsed.success && parsed.chapterId) {
            chapterId = parsed.chapterId
            chapterTitle = parsed.title
            send(EventType.CHAPTER_CREATED, { chapterId: parsed.chapterId, title: parsed.title, chapterNumber: parsed.chapterNumber })
          }
        } catch {}
      }

      messages.push({ role: 'tool', tool_call_id: call.id, content: result })
    }
  }

  // 保存 AI 消息到 writing session（与桌面端创作模式共享 writingSessions）
  if (finalContent || collectedToolCalls.length > 0 || chapterId) {
    const assistantMsg = {
      id: generateId(),
      role: 'assistant',
      kind: chapterId
        ? 'novel_draft'
        : (mode === 'instruction' ? 'instruction_result' : 'discussion'),
      content: finalContent,
      reasoning: fullReasoning || undefined,
      chapterId: chapterId || undefined,
      chapterTitle: chapterTitle || undefined,
      toolCalls: collectedToolCalls.length > 0 ? collectedToolCalls : undefined,
      timestamp: Date.now(),
    }
    session.messages.push(assistantMsg)
    session.savedAt = Date.now()
    saveSession(session)
  }

  send(EventType.CHAT_DONE, { finalContent, sessionId: wSessionId })
  res.end()
}

module.exports = { handleWriting, WRITING_TOOLS }
