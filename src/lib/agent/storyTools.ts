import type { ToolDefinition, ToolCall } from '@/types'

export const STORY_TOOLS: ToolDefinition[] = [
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
      name: 'read_chapter_summaries',
      description: '读取区间内各章摘要',
      parameters: {
        type: 'object',
        properties: {
          from: { type: 'integer' },
          to: { type: 'integer' },
        },
        required: ['from', 'to'],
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
      description: '列出灵感笔记目录（标题/标签/更新时间，不含正文）。用户聊到灵感/伏笔/剧情走向时先调用此工具了解有哪些灵感',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_inspiration',
      description: '按标题或标签读取一条灵感笔记的完整内容。灵感笔记是用户记录的未定稿剧情想法，仅在与用户讨论灵感/伏笔/剧情走向时读取',
      parameters: {
        type: 'object',
        properties: { keyword: { type: 'string', description: '灵感标题或标签' } },
        required: ['keyword'],
      },
    },
  },
]

const TOOL_RESULT_MAX_CHARS = 30000

export async function executeStoryTool(workspaceId: string, call: ToolCall): Promise<string> {
  let args: Record<string, unknown> = {}
  try { args = JSON.parse(call.function.arguments || '{}') } catch { }

  let result: string
  switch (call.function.name) {
    case 'get_outline':
      result = await window.api.storyTools.getOutline(workspaceId); break
    case 'read_chapter':
      result = await window.api.storyTools.readChapter(workspaceId, Number(args.chapter)); break
    case 'read_chapter_summaries':
      result = await window.api.storyTools.readChapterSummaries(workspaceId, Number(args.from), Number(args.to)); break
    case 'read_card':
      result = await window.api.storyTools.readCard(workspaceId, String(args.name ?? '')); break
    case 'list_cards':
      result = await window.api.storyTools.listCards(workspaceId, args.type as import('@/types').StoryCardType | undefined); break
    case 'search_story':
      result = await window.api.storyTools.searchStory(workspaceId, String(args.keyword ?? '')); break
    case 'list_inspirations':
      result = await window.api.storyTools.listInspirations(workspaceId); break
    case 'read_inspiration':
      result = await window.api.storyTools.readInspiration(workspaceId, String(args.keyword ?? '')); break
    default:
      return `错误：未知工具 ${call.function.name}`
  }

  if (result.length > TOOL_RESULT_MAX_CHARS) {
    return result.slice(0, TOOL_RESULT_MAX_CHARS) + '\n\n[内容过长已截断，请用更精确的范围或关键词分次获取]'
  }
  return result
}
