// 联网检索工具（主进程）
// - baiduSearch: 调用百度千帆 AI 搜索 API
// - fetchUrl: 抓取网页正文（cheerio 提取 + GitHub raw 镜像回退）
// 适配自参考项目「综合检索」的 src/tools/search.ts + fetcher.ts
const cheerio = require('cheerio')

const BAIDU_ENDPOINT = 'https://qianfan.baidubce.com/v2/ai_search/web_search'

const COMMON_HEADERS = {
  // 模拟正常浏览器，避免部分站点反爬
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
  'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
}

const FETCH_TIMEOUT_MS = 15000

/** 带超时的 fetch 封装 */
async function fetchWithTimeout(url, init) {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS)
  try {
    return await fetch(url, { ...init, signal: ctrl.signal })
  } finally {
    clearTimeout(timer)
  }
}

/**
 * 调用百度千帆 AI 搜索 API
 * 文档：https://cloud.baidu.com/doc/qianfan-api/s/Wmbq4z7e5
 * @param {object} param0
 * @param {string} param0.apiKey  百度千帆 API Key
 * @param {string} param0.query   搜索关键词（API 截断到 72 字符 = 36 汉字）
 * @param {number} [param0.topK]  返回条数
 * @param {string} [param0.recencyFilter] week|month|semiyear|year
 */
async function baiduSearch({ apiKey, query, topK, recencyFilter }) {
  if (!apiKey) throw new Error('未配置百度搜索 API Key')
  // query 截断到 72 字符（官方限制：36 汉字 = 72 字符位）
  const q = String(query || '').slice(0, 72)
  if (!q.trim()) throw new Error('搜索关键词为空')

  const body = {
    messages: [{ role: 'user', content: q }],
    search_source: 'baidu_search_v2',
    resource_type_filter: [{ type: 'web', top_k: topK ?? 8 }],
  }
  if (recencyFilter) body.search_recency_filter = recencyFilter

  const resp = await fetchWithTimeout(BAIDU_ENDPOINT, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify(body),
  })

  const text = await resp.text()
  if (!resp.ok) {
    throw new Error(`百度搜索请求失败 ${resp.status}: ${text.slice(0, 300)}`)
  }

  const data = JSON.parse(text)
  if (data.code) {
    throw new Error(`百度搜索业务错误 ${data.code}: ${data.message}`)
  }

  const refs = data.references ?? []
  return refs.map((r) => ({
    id: r.id,
    title: r.title ?? '',
    url: r.url ?? '',
    // content 与 snippet 当前等价（均 ≤2000 字片段）
    snippet: r.content ?? r.snippet ?? '',
    date: r.date,
    website: r.website,
  }))
}

// ===== 网页抓取（完整平移参考项目 fetcher.ts） =====

/** 解析 GitHub 仓库 URL，返回 owner/repo */
function parseGithubRepo(url) {
  try {
    const u = new URL(url, 'https://github.com')
    if (u.hostname !== 'github.com' && u.hostname !== 'www.github.com') return null
    const parts = u.pathname.split('/').filter(Boolean)
    if (parts.length < 2) return null
    return { owner: parts[0], repo: parts[1].replace(/\.git$/, '') }
  } catch {
    return null
  }
}

const README_CANDIDATES = [
  'README.md', 'README.zh.md', 'README.CN.md', 'readme.md',
  'README.MD', 'README.rst', 'README.txt', 'README',
]

const BRANCH_CANDIDATES = ['main', 'master']

const GITHUB_RAW_MIRRORS = [
  'https://raw.githubusercontent.com',
  'https://ghproxy.net/https://raw.githubusercontent.com',
  'https://gh-proxy.com/https://raw.githubusercontent.com',
  'https://mirror.ghproxy.com/https://raw.githubusercontent.com',
  'https://ghps.cc/https://raw.githubusercontent.com',
]

async function tryFetchRaw(rawUrl) {
  try {
    const resp = await fetchWithTimeout(rawUrl, { headers: COMMON_HEADERS })
    if (!resp.ok) return null
    const text = await resp.text()
    if (!text || text.length < 10 || text.trimStart().startsWith('<!DOCTYPE')) return null
    return text
  } catch {
    return null
  }
}

async function fetchGithubReadme(owner, repo, maxChars) {
  for (const branch of BRANCH_CANDIDATES) {
    for (const file of README_CANDIDATES) {
      for (const mirror of GITHUB_RAW_MIRRORS) {
        const rawUrl = `${mirror}/${owner}/${repo}/${branch}/${file}`
        const text = await tryFetchRaw(rawUrl)
        if (text) {
          return {
            url: `https://github.com/${owner}/${repo}`,
            title: `${owner}/${repo} · ${file}`,
            content: text.slice(0, maxChars),
            length: text.length,
            kind: 'github',
          }
        }
      }
    }
  }
  return null
}

async function fetchWebpage(url, maxChars) {
  const resp = await fetchWithTimeout(url, { headers: COMMON_HEADERS })
  if (!resp.ok) {
    throw new Error(`HTTP ${resp.status}`)
  }
  const html = await resp.text()
  const $ = cheerio.load(html)

  // 移除噪声节点
  $('script,style,noscript,iframe,nav,footer,header,aside,form,svg').remove()

  const title = $('title').first().text().trim() || $('h1').first().text().trim() || url
  const body = $('article').text() || $('main').text() || $('body').text() || ''
  const content = body.replace(/\s+/g, ' ').trim()

  return {
    url,
    title: title.slice(0, 200),
    content: content.slice(0, maxChars),
    length: content.length,
    kind: 'web',
  }
}

/**
 * 智能抓取网页：GitHub 仓库 URL → raw README；其他 → 通用正文提取
 */
async function fetchUrl({ url, maxChars = 6000 }) {
  if (!url || typeof url !== 'string') throw new Error('URL 为空')

  // GitHub 仓库首页 → 取 README 原文
  const gh = parseGithubRepo(url)
  if (gh) {
    const readme = await fetchGithubReadme(gh.owner, gh.repo, maxChars)
    if (readme) return readme
  }

  // 已经是 raw.githubusercontent.com 链接 → 遍历镜像尝试
  try {
    const u = new URL(url)
    if (u.hostname === 'raw.githubusercontent.com') {
      const rawPath = u.pathname
      for (const mirror of GITHUB_RAW_MIRRORS) {
        const text = await tryFetchRaw(`${mirror}${rawPath}`)
        if (text) {
          return {
            url,
            title: u.pathname.split('/').pop() || url,
            content: text.slice(0, maxChars),
            length: text.length,
            kind: 'github',
          }
        }
      }
    }
  } catch {
    // 非法 URL，落到下面通用分支
  }

  return await fetchWebpage(url, maxChars)
}

// ===== 测试连接 =====
async function testBaiduSearch(apiKey) {
  try {
    const results = await baiduSearch({ apiKey, query: '测试', topK: 1 })
    return { ok: true, count: results.length }
  } catch (err) {
    return { ok: false, error: err.message || String(err) }
  }
}

function registerSearchToolsIpc(ipcMain, store) {
  ipcMain.handle('searchTools:search', async (event, payload) => {
    const s = store.get('settings')
    const apiKey = (payload && payload.apiKey) || s.baiduSearchApiKey
    return baiduSearch({
      apiKey,
      query: payload?.query,
      topK: payload?.topK,
      recencyFilter: payload?.recencyFilter,
    })
  })

  ipcMain.handle('searchTools:fetch', async (event, payload) => {
    return fetchUrl({
      url: payload?.url,
      maxChars: payload?.maxChars,
    })
  })

  ipcMain.handle('searchTools:test', async (event, apiKey) => {
    return testBaiduSearch(apiKey)
  })
}

module.exports = {
  registerSearchToolsIpc,
  baiduSearch,
  fetchUrl,
  testBaiduSearch,
}
