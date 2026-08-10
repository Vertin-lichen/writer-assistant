import type { ToolDefinition, ToolCall, StoryCardType, StoryCard } from '@/types'

// ===== 写入类工具集合（受 autoUpdate 策略控制）=====
const WRITE_TOOLS = new Set([
  'create_card', 'update_card', 'merge_cards', 'delete_card', 'update_card_meta',
  'add_chapter', 'update_chapter', 'delete_chapter', 'merge_chapters',
  'update_chapter_summary', 'create_arc_summary', 'update_arc_summary', 'delete_arc_summary',
  'create_inspiration', 'update_inspiration', 'delete_inspiration',
])

// ===== 灵感写入工具（仅指令模式可用，创作模式只读）=====
const INSPIRATION_WRITE_TOOLS = new Set([
  'create_inspiration', 'update_inspiration', 'delete_inspiration',
])

// ===== 工具定义 =====
export const INSTRUCTION_TOOLS: ToolDefinition[] = [
  {
    type: 'function',
    function: {
      name: 'create_card',
      description: '创建一张新的故事卡片（角色/场景/设定/时间线/物品）。调用前请先用 list_cards 检查是否已有相同/相似的卡片，若已有则用 update_card 或 merge_cards。本工具会在创建前自动检查精确匹配，命中时自动转 update',
      parameters: {
        type: 'object',
        properties: {
          type: { type: 'string', enum: ['character', 'scene', 'setting', 'timeline', 'item'] },
          name: { type: 'string', description: '卡片名称（小说中常用称呼）' },
          aliases: { type: 'string', description: '别名，逗号分隔。建议把小说中出现过的所有称呼都加上' },
          content: {
            type: 'object',
            description: '卡片内容 JSON。可自由扩展字段（如伤势/服饰/技能/阵营/战绩/位置/装备等）。鼓励数组型字段如 "技能": ["剑诀·破阵子"]',
            additionalProperties: true,
          },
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
      description: '更新已有故事卡片的内容（深合并 JSON patch）。可新增字段（如首次受伤时增加"伤势"字段）',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: '卡片名称或别名' },
          patch: { type: 'object', description: '要更新的字段（深合并）', additionalProperties: true },
          aliases_add: { type: 'string', description: '要追加的别名，逗号分隔（可选）' },
          note: { type: 'string', description: '变更原因' },
        },
        required: ['name', 'patch', 'note'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'merge_cards',
      description: '合并多张卡片到一张。当你判定小说中的不同称呼实际指同一对象时主动调用。源卡片会被删除，内容深合并到 target，别名取并集',
      parameters: {
        type: 'object',
        properties: {
          target: { type: 'string', description: '目标卡片名或别名（保留这张）' },
          sources: {
            type: 'array', items: { type: 'string' },
            description: '源卡片名或别名列表（被合并后删除）',
          },
          strategy: {
            type: 'string', enum: ['keep_target', 'merge_all'],
            description: 'keep_target=保留 target 字段，仅合并别名；merge_all=深合并所有源卡片的字段到 target（字段冲突时 target 优先）',
          },
          note: { type: 'string', description: '合并原因（如：第3章确认小欧与欧阳天华是同一人）' },
        },
        required: ['target', 'sources', 'strategy', 'note'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'delete_card',
      description: '删除卡片（重复/错误/废弃时调用）',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: '卡片名或别名' },
          reason: { type: 'string', description: '删除原因' },
        },
        required: ['name', 'reason'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'update_card_meta',
      description: '更新卡片元信息（名称/别名/类型/钉选状态）。用于改名、补充别名、调整类型',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: '当前卡片名或别名' },
          newName: { type: 'string', description: '新名称（可选）' },
          newAliases: { type: 'string', description: '新别名列表，逗号分隔（可选，会覆盖旧别名）' },
          addAliases: { type: 'string', description: '要追加的别名，逗号分隔（可选，与 newAliases 互斥）' },
          newType: { type: 'string', enum: ['character', 'scene', 'setting', 'timeline', 'item'] },
          pinned: { type: 'boolean', description: '是否钉选（钉选后每次注入上下文）' },
        },
        required: ['name'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'update_chapter_summary',
      description: '更新指定章节的摘要',
      parameters: {
        type: 'object',
        properties: {
          chapter: { type: 'integer', description: '章节号' },
          summary: { type: 'string', description: '章节摘要（150字内）' },
        },
        required: ['chapter', 'summary'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'create_arc_summary',
      description: '创建或更新卷总结（默认 minor 层级）',
      parameters: {
        type: 'object',
        properties: {
          from: { type: 'integer', description: '起始章号' },
          to: { type: 'integer', description: '结束章号' },
          content: { type: 'string', description: '卷总结内容' },
          level: { type: 'string', enum: ['minor', 'major'], description: '层级：minor=5章卷，major=10章卷。默认 minor' },
        },
        required: ['from', 'to', 'content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'update_arc_summary',
      description: '更新已有卷总结内容',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'string', description: '卷总结 ID' },
          content: { type: 'string', description: '新内容' },
        },
        required: ['id', 'content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'delete_arc_summary',
      description: '删除卷总结',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'string', description: '卷总结 ID' },
          reason: { type: 'string' },
        },
        required: ['id', 'reason'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'add_chapter',
      description: '添加新章节到小说。仅指令模式下调用；创作模式下系统会自动保存成稿，无需调用',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: '章节标题' },
          content: { type: 'string', description: '章节正文' },
          summary: { type: 'string', description: '章节摘要（150字内，可选）' },
        },
        required: ['title', 'content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'update_chapter',
      description: '更新章节标题/正文/摘要',
      parameters: {
        type: 'object',
        properties: {
          chapter: { type: 'integer', description: '章节号（1-based）' },
          title: { type: 'string', description: '新标题（可选）' },
          content: { type: 'string', description: '新正文（可选）' },
          summary: { type: 'string', description: '新摘要（可选）' },
        },
        required: ['chapter'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'delete_chapter',
      description: '删除章节（谨慎使用）',
      parameters: {
        type: 'object',
        properties: {
          chapter: { type: 'integer', description: '章节号' },
          reason: { type: 'string', description: '删除原因' },
        },
        required: ['chapter', 'reason'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'merge_chapters',
      description: '合并连续多章为一章。常用于过短的章节合并',
      parameters: {
        type: 'object',
        properties: {
          fromChapter: { type: 'integer', description: '起始章号（含）' },
          toChapter: { type: 'integer', description: '结束章号（含）' },
          newTitle: { type: 'string', description: '合并后新标题' },
        },
        required: ['fromChapter', 'toChapter', 'newTitle'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_all_cards',
      description: '列出当前工作区所有卡片的完整清单（含 ID/名称/别名/类型/字段结构）。在执行合并或批量更新前调用，确认现状',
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
      name: 'create_inspiration',
      description: '创建一条灵感笔记（未定稿的剧情想法/伏笔/讨论素材）。指令模式可用；创作模式开启「灵感自由访问」后也可用。创建前可先 list_inspirations 查重',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: '灵感标题，如「男主黑化伏笔」' },
          content: { type: 'string', description: '灵感内容（Markdown）' },
          tags: { type: 'string', description: '标签，逗号分隔（可选）' },
          note: { type: 'string', description: '创建原因' },
        },
        required: ['title', 'content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'update_inspiration',
      description: '更新一条灵感笔记的标题/内容/标签。指令模式可用；创作模式开启「灵感自由访问」后也可用',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: '要更新的灵感标题' },
          newTitle: { type: 'string', description: '新标题（可选）' },
          content: { type: 'string', description: '新内容（可选，整体覆盖）' },
          tags: { type: 'string', description: '新标签，逗号分隔（可选）' },
          note: { type: 'string', description: '变更原因' },
        },
        required: ['title'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'delete_inspiration',
      description: '删除一条灵感笔记（废弃/已落地时调用）。指令模式可用；创作模式开启「灵感自由访问」后也可用',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: '灵感标题' },
          reason: { type: 'string', description: '删除原因' },
        },
        required: ['title', 'reason'],
      },
    },
  },
]

// ===== 工具执行器 =====
export async function executeInstructionTool(
  workspaceId: string,
  novelId: string,
  call: ToolCall,
  autoUpdate: boolean,
  mode?: 'writing' | 'instruction',
  inspirationFreeAccess?: boolean,
): Promise<string> {
  let args: Record<string, unknown> = {}
  try { args = JSON.parse(call.function.arguments || '{}') } catch {}

  // 创作模式灵感写入：仅在自由访问模式开启时放行，否则禁用
  if (mode === 'writing' && !inspirationFreeAccess && INSPIRATION_WRITE_TOOLS.has(call.function.name)) {
    return `策略限制：创作模式下不允许修改灵感笔记（只读）。`
      + `如需修改，请在设置中开启「灵感自由访问」或切换到指令模式后重试。`
      + `\n本指令未执行：${call.function.name}(${JSON.stringify(args).slice(0, 200)})`
  }

  // autoUpdate 策略守护：写入类工具被禁用
  if (!autoUpdate && WRITE_TOOLS.has(call.function.name)) {
    return `策略限制：workspace.policies.autoUpdateCards=false，写入类工具被禁用。`
      + `请用户在工作区策略中开启自动更新，或在指令中明确确认。`
      + `\n本指令未执行：${call.function.name}(${JSON.stringify(args).slice(0, 200)})`
  }

  switch (call.function.name) {
    case 'create_card': {
      const name = String(args.name)
      const aliases = String(args.aliases || '')

      // 兜底：精确匹配 name 或别名 → 自动转 update（防 AI 偶尔没看清列表的低级错误）
      const cards = await window.api.storyCards.list(workspaceId)
      const existing = findCardWithAliases(cards, name, aliases)

      if (existing) {
        const oldObj = safeJson(existing.content)
        const newObj = deepMerge(oldObj, (args.content as Record<string, unknown>) || {})
        const mergedAliases = mergeAliases(existing.aliases, aliases)
        await window.api.storyCards.update(existing.id, {
          content: JSON.stringify(newObj, null, 2),
          aliases: mergedAliases,
        }, { changeNote: `AI create 命中既有卡片「${existing.name}」，自动转为 update`, chapterNumber: 0 })
        return `检测到卡片「${name}」已存在（实际匹配：${existing.name}），已自动合并更新而非重复创建`
      }

      const card = await window.api.storyCards.create({
        workspaceId,
        type: args.type as StoryCardType,
        name,
        aliases,
        content: JSON.stringify(args.content, null, 2),
        firstAppearanceChapter: null,
      }, { changeNote: String(args.note), chapterNumber: 0 })
      return `已创建卡片：${card.name}（${card.type}）`
    }

    case 'update_card': {
      const cards = await window.api.storyCards.list(workspaceId)
      const target = findCard(cards, String(args.name))
      if (!target) return `未找到卡片：${args.name}`
      const oldObj = safeJson(target.content)
      const patchObj = (args.patch && typeof args.patch === 'object')
        ? args.patch as Record<string, unknown> : {}
      const newObj = deepMerge(oldObj, patchObj)

      // 处理 aliases_add：追加别名
      let newAliases = target.aliases
      if (args.aliases_add) {
        newAliases = mergeAliases(target.aliases, String(args.aliases_add))
      }

      await window.api.storyCards.update(target.id, {
        content: JSON.stringify(newObj, null, 2),
        aliases: newAliases,
      }, { changeNote: String(args.note), chapterNumber: 0 })
      return `已更新卡片：${target.name}`
    }

    case 'merge_cards': {
      const cards = await window.api.storyCards.list(workspaceId)
      const target = findCard(cards, String(args.target))
      if (!target) return `未找到目标卡片：${args.target}`

      const sourceNames = (args.sources as string[]) || []
      const sources = sourceNames
        .map((n) => findCard(cards, n))
        .filter((c): c is StoryCard => c !== undefined)

      if (sources.length === 0) return `未找到任何源卡片：${sourceNames.join(', ')}`

      const targetObj = safeJson(target.content)
      const strategy = String(args.strategy || 'keep_target')

      if (strategy === 'merge_all') {
        for (const src of sources) {
          const srcObj = safeJson(src.content)
          // 字段冲突时 target 优先（已存在的字段保留 target 的值）
          for (const [k, v] of Object.entries(srcObj)) {
            if (targetObj[k] === undefined) targetObj[k] = v
            else if (Array.isArray(targetObj[k]) && Array.isArray(v)) {
              targetObj[k] = [...new Set([...(targetObj[k] as unknown[]), ...v])]
            }
          }
        }
      }
      // keep_target 策略下不动 target 字段，只合并别名和保留 source 名称作别名

      // 合并别名 + 把 source name 也并入别名
      const aliasSet = new Set<string>()
      target.aliases.split(',').forEach((s) => { const t = s.trim(); if (t) aliasSet.add(t) })
      for (const src of sources) {
        src.aliases.split(',').forEach((s) => { const t = s.trim(); if (t) aliasSet.add(t) })
        aliasSet.add(src.name)
      }
      const mergedAliases = Array.from(aliasSet).join(',')

      await window.api.storyCards.update(target.id, {
        content: JSON.stringify(targetObj, null, 2),
        aliases: mergedAliases,
      }, { changeNote: `合并 ${sources.length} 张卡片[${sources.map((s) => s.name).join(', ')}]到本卡片：${args.note}`, chapterNumber: 0 })

      // 删除源卡片
      for (const src of sources) {
        await window.api.storyCards.delete(src.id)
      }

      return `已合并 ${sources.length} 张卡片到「${target.name}」，源卡片已删除。合并后别名：${mergedAliases}`
    }

    case 'delete_card': {
      const cards = await window.api.storyCards.list(workspaceId)
      const target = findCard(cards, String(args.name))
      if (!target) return `未找到卡片：${args.name}`
      await window.api.storyCards.delete(target.id)
      return `已删除卡片「${target.name}」：${args.reason}`
    }

    case 'update_card_meta': {
      const cards = await window.api.storyCards.list(workspaceId)
      const target = findCard(cards, String(args.name))
      if (!target) return `未找到卡片：${args.name}`

      const updates: { name?: string; aliases?: string; type?: StoryCardType; pinned?: boolean } = {}
      if (args.newName) updates.name = String(args.newName)
      if (args.newAliases) updates.aliases = String(args.newAliases)
      else if (args.addAliases) {
        updates.aliases = mergeAliases(target.aliases, String(args.addAliases))
      }
      if (args.newType) updates.type = args.newType as StoryCardType
      if (args.pinned !== undefined) updates.pinned = Boolean(args.pinned)

      await window.api.storyCards.update(target.id, updates, {
        changeNote: 'update_card_meta 指令调用',
        chapterNumber: 0,
      })
      return `已更新卡片元信息「${target.name}」`
    }

    case 'update_chapter_summary': {
      const chapters = await window.api.chapters.list(novelId)
      const ch = chapters.find((c) => c.chapterNumber === Number(args.chapter))
      if (!ch) return `未找到第${args.chapter}章`
      await window.api.chapters.update(ch.id, { summary: String(args.summary) })
      return `已更新第${args.chapter}章摘要`
    }

    case 'create_arc_summary': {
      const level = (args.level === 'major' ? 'major' : 'minor') as 'minor' | 'major'
      await window.api.arcSummaries.add(
        novelId, Number(args.from), Number(args.to), String(args.content), level,
      )
      return `已创建卷总结：第${args.from}-${args.to}章（${level}）`
    }

    case 'update_arc_summary': {
      await window.api.arcSummaries.update(String(args.id), String(args.content))
      return `已更新卷总结`
    }

    case 'delete_arc_summary': {
      await window.api.arcSummaries.delete(String(args.id))
      return `已删除卷总结：${args.reason}`
    }

    case 'add_chapter': {
      const meta = await window.api.chapters.add(
        novelId,
        String(args.title),
        String(args.content),
      )
      if (args.summary) {
        await window.api.chapters.update(meta.id, { summary: String(args.summary) })
      }
      return `已添加章节「${args.title}」(id=${meta.id})`
    }

    case 'update_chapter': {
      const chapters = await window.api.chapters.list(novelId)
      const ch = chapters.find((c) => c.chapterNumber === Number(args.chapter))
      if (!ch) return `未找到第${args.chapter}章`

      const updates: { title?: string; content?: string; summary?: string } = {}
      if (args.title) updates.title = String(args.title)
      if (args.content) updates.content = String(args.content)
      if (args.summary) updates.summary = String(args.summary)

      if (Object.keys(updates).length === 0) return `未指定任何更新字段`
      await window.api.chapters.update(ch.id, updates)
      return `已更新第${args.chapter}章`
    }

    case 'delete_chapter': {
      const chapters = await window.api.chapters.list(novelId)
      const ch = chapters.find((c) => c.chapterNumber === Number(args.chapter))
      if (!ch) return `未找到第${args.chapter}章`
      await window.api.chapters.delete(ch.id)
      return `已删除第${args.chapter}章「${ch.title}」：${args.reason}`
    }

    case 'merge_chapters': {
      const all = await window.api.chapters.getAll(novelId)
      const from = Number(args.fromChapter)
      const to = Number(args.toChapter)
      const targets = all
        .filter((c) => c.chapterNumber >= from && c.chapterNumber <= to)
        .sort((a, b) => a.chapterNumber - b.chapterNumber)
      if (targets.length < 2) return `需至少 2 章才能合并`

      // 拼接内容
      const mergedContent = targets.map((c) => `# ${c.title}\n\n${c.content}`).join('\n\n---\n\n')

      // 删除除第一章外的其他章节
      for (let i = 1; i < targets.length; i++) {
        await window.api.chapters.delete(targets[i].id)
      }

      // 更新第一章
      await window.api.chapters.update(targets[0].id, {
        title: String(args.newTitle),
        content: mergedContent,
      })
      return `已合并第${from}-${to}章为「${args.newTitle}」`
    }

    case 'list_all_cards': {
      const cards = await window.api.storyCards.list(workspaceId, args.type as StoryCardType | undefined)
      if (cards.length === 0) return '当前工作区无卡片'
      const lines = cards.map((c) => {
        const fields = Object.keys(safeJson(c.content)).join('/')
        return `- [${c.id}] ${c.type}·${c.name} (别名:${c.aliases || '无'}) 字段:${fields || '空'}`
      })
      return `共 ${cards.length} 张卡片：\n${lines.join('\n')}`
    }

    case 'create_inspiration': {
      const title = String(args.title)
      const note = await window.api.inspirations.create({
        novelId,
        workspaceId,
        title,
        content: String(args.content ?? ''),
        tags: String(args.tags ?? ''),
      })
      return `已创建灵感笔记《${note.title}》${args.note ? `（原因：${args.note}）` : ''}`
    }

    case 'update_inspiration': {
      const hits = await window.api.inspirations.search(workspaceId, String(args.title ?? ''))
      const target = hits.find((n) => n.title === args.title) || hits[0]
      if (!target) return `未找到灵感笔记：${args.title}（可用 list_inspirations 查看目录）`
      const updates: { title?: string; content?: string; tags?: string } = {}
      if (args.newTitle) updates.title = String(args.newTitle)
      if (args.content !== undefined) updates.content = String(args.content)
      if (args.tags !== undefined) updates.tags = String(args.tags)
      await window.api.inspirations.update(target.id, updates)
      return `已更新灵感笔记《${target.title}》${args.note ? `（原因：${args.note}）` : ''}`
    }

    case 'delete_inspiration': {
      const hits = await window.api.inspirations.search(workspaceId, String(args.title ?? ''))
      const target = hits.find((n) => n.title === args.title) || hits[0]
      if (!target) return `未找到灵感笔记：${args.title}`
      await window.api.inspirations.delete(target.id)
      return `已删除灵感笔记《${target.title}》：${args.reason}`
    }

    default:
      return `未知工具：${call.function.name}`
  }
}

// ===== 辅助函数 =====

/** 精确匹配 name 或别名查找卡片 */
function findCard(cards: StoryCard[], nameOrAlias: string): StoryCard | undefined {
  if (!nameOrAlias) return undefined
  return cards.find((c) =>
    c.name === nameOrAlias ||
    c.aliases.split(',').map((s) => s.trim()).includes(nameOrAlias),
  )
}

/** 检查 name 和 aliases 是否命中既有卡片（用于 create_card 兜底） */
function findCardWithAliases(cards: StoryCard[], name: string, aliases: string): StoryCard | undefined {
  // 1. name 精确匹配
  let hit = findCard(cards, name)
  if (hit) return hit
  // 2. aliases 中任一精确匹配既有卡片名
  if (aliases) {
    for (const a of aliases.split(',').map((s) => s.trim())) {
      if (!a) continue
      hit = findCard(cards, a)
      if (hit) return hit
    }
  }
  return undefined
}

/** 合并别名（取并集，去空白） */
function mergeAliases(existing: string, adding: string): string {
  const set = new Set<string>()
  existing.split(',').forEach((s) => { const t = s.trim(); if (t) set.add(t) })
  adding.split(',').forEach((s) => { const t = s.trim(); if (t) set.add(t) })
  return Array.from(set).join(',')
}

function safeJson(text: string): Record<string, unknown> {
  try { return JSON.parse(text) } catch { return {} }
}

function deepMerge(target: Record<string, unknown>, patch: Record<string, unknown>): Record<string, unknown> {
  const out = { ...target }
  for (const [k, v] of Object.entries(patch)) {
    out[k] = (v && typeof v === 'object' && !Array.isArray(v) && typeof out[k] === 'object' && out[k] !== null)
      ? deepMerge(out[k] as Record<string, unknown>, v as Record<string, unknown>)
      : v
  }
  return out
}

// 重新导出别名供内部使用
export { findCard as _findCard, findCardWithAliases as _findCardWithAliases, mergeAliases as _mergeAliases, safeJson as _safeJson, deepMerge as _deepMerge }
