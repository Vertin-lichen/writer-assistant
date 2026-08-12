// 联网检索工具（渲染进程）
// - 工具定义：web_search + fetch_url
// - 预算守护：硬性约束单轮搜索/抓取次数，不依赖提示词自觉
// - 执行器：通过 IPC 调用主进程（baiduSearch / fetchUrl）
// 适配自参考项目「综合检索」的 src/tools/search.ts
import type { ToolDefinition, ToolCall, AppSettings } from '@/types'

/** 检索工具定义（注入 LLM 的 tools 数组） */
export const SEARCH_TOOLS: ToolDefinition[] = [
  {
    type: 'function',
    function: {
      name: 'web_search',
      description:
        '调用百度搜索引擎检索全网实时信息。用于补充知识截止日期之后的事实、最新数据、版本信息、新闻、技术文档等。每次调用只聚焦一个搜索角度，关键词简短精准（不超过36个汉字）。',
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: '搜索关键词，简短精准（≤36 汉字）',
          },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'fetch_url',
      description:
        '抓取指定网页的正文内容。用于读取搜索结果链接的原文（如 GitHub README、官方文档全文、技术博客详情）。优先使用搜索结果返回的 url。',
      parameters: {
        type: 'object',
        properties: {
          url: {
            type: 'string',
            description: '网页地址（优先来自 web_search 结果的 url）',
          },
        },
        required: ['url'],
      },
    },
  },
]

/** 判断是否为检索工具调用 */
export function isSearchTool(name: string): boolean {
  return name === 'web_search' || name === 'fetch_url'
}

/** 预算守护：硬性约束单轮内搜索/抓取次数 */
export interface BudgetGuard {
  canSearch(): boolean
  canFetch(): boolean
  consumeSearch(): void
  consumeFetch(): void
  remaining(): { search: number; fetch: number }
}

export function createBudgetGuard(settings: AppSettings): BudgetGuard {
  let search = settings.searchBudget ?? 3
  let fetch = settings.fetchBudget ?? 3
  return {
    canSearch: () => search > 0,
    canFetch: () => fetch > 0,
    consumeSearch: () => {
      search--
    },
    consumeFetch: () => {
      fetch--
    },
    remaining: () => ({ search, fetch }),
  }
}

/**
 * 执行检索工具调用
 * - 预算耗尽时返回提示性文本，模型据此收束
 * - 失败时返回错误 JSON，不抛异常（避免阻断 Agent Loop）
 */
export async function executeSearchTool(
  call: ToolCall,
  settings: AppSettings,
  guard: BudgetGuard,
): Promise<string> {
  let args: { query?: string; url?: string } = {}
  try {
    args = JSON.parse(call.function.arguments || '{}')
  } catch {
    return JSON.stringify({ error: '工具参数解析失败' })
  }

  if (call.function.name === 'web_search') {
    if (!guard.canSearch()) {
      return '搜索预算已耗尽，请基于现有材料回答，不要再次调用 web_search。'
    }
    guard.consumeSearch()
    try {
      const results = await window.api.searchTools.search({
        query: String(args.query ?? ''),
        topK: settings.searchTopK ?? 8,
        recencyFilter: settings.searchRecencyFilter || undefined,
      })
      // 压缩每条 snippet，控制注入上下文体积
      const maxChars = settings.searchSnippetMaxChars ?? 400
      const compact = results.map((r) => ({
        id: r.id,
        title: r.title,
        snippet: (r.snippet || '').slice(0, maxChars),
        url: r.url,
        date: r.date,
        website: r.website,
      }))
      const rem = guard.remaining()
      console.log(`[searchTools] web_search "${args.query}" → ${results.length} 条，剩余预算 search=${rem.search} fetch=${rem.fetch}`)
      return JSON.stringify(compact)
    } catch (err) {
      console.warn('[searchTools] web_search failed:', err)
      return JSON.stringify({ error: `搜索失败: ${err instanceof Error ? err.message : String(err)}` })
    }
  }

  if (call.function.name === 'fetch_url') {
    if (!guard.canFetch()) {
      return '抓取预算已耗尽，请基于已有材料回答，不要再次调用 fetch_url。'
    }
    guard.consumeFetch()
    try {
      const page = await window.api.searchTools.fetch({
        url: String(args.url ?? ''),
        maxChars: settings.fetchMaxChars ?? 6000,
      })
      const rem = guard.remaining()
      console.log(`[searchTools] fetch_url "${args.url}" → ${page.length} 字符，剩余预算 search=${rem.search} fetch=${rem.fetch}`)
      return JSON.stringify({
        url: page.url,
        title: page.title,
        kind: page.kind,
        content: page.content,
      })
    } catch (err) {
      console.warn('[searchTools] fetch_url failed:', err)
      return JSON.stringify({ error: `抓取失败: ${err instanceof Error ? err.message : String(err)}` })
    }
  }

  return JSON.stringify({ error: `未知工具：${call.function.name}` })
}

/** 注入到系统提示词的检索使用规范 */
export const SEARCH_GUIDE_PROMPT = `

# 联网检索能力（可选）
你被赋予了联网检索能力，可在需要时调用以下工具：
- web_search：调用百度搜索，返回多条网页结果（含标题、摘要、URL）
- fetch_url：抓取指定网页正文（用于读取搜索结果链接的原文）

## 使用原则
1. 仅当问题涉及最新事实/版本/数据/新闻/技术文档，或你的知识不足以回答时才检索。
2. 每次 web_search 只聚焦一个搜索角度，关键词简短精准。
3. 检索结果以 [序号] 或 [来源标题] 标注引用，不要大段粘贴原文。
4. 检索预算有限（搜索/抓取各有上限），信息充分后立即停止检索并基于材料作答。
5. 若工具返回错误或预算耗尽提示，停止检索，基于现有材料回答。
6. 创作模式下，检索仅用于事实核查/资料补充，正文创作不得直接粘贴网页内容。`
