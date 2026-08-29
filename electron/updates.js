/**
 * 更新检查（多数据源顺序回退）
 *
 * 数据源顺序：GitHub API 直连 → gh 镜像代理 → jsDelivr 仓库 CHANGELOG。
 * - api.github.com 在部分网络（尤其大陆）不可达；未鉴权限流 60 次/时/IP，
 *   镜像代理的共享出口 IP 也常年撞限流（表现为 403）。
 * - jsDelivr 国内可达、无限流，直接读仓库 CHANGELOG 解析最新版本段作最终兜底
 *   （注意 jsDelivr 对分支引用有数小时缓存，兜底场景下版本提示可能略滞后）。
 */

const APP_REPO = 'Vertin-lichen/writer-assistant'
const APP_RELEASES_URL = `https://github.com/${APP_REPO}/releases`
const APP_CHANGELOG_PATH = `${APP_REPO}@main/writer-assistant-desktop/CHANGELOG.md`

const UPDATE_SOURCES = [
  { kind: 'api', base: 'https://api.github.com' },
  { kind: 'api', base: 'https://gh-proxy.com/https://api.github.com' },
  { kind: 'api', base: 'https://ghfast.top/https://api.github.com' },
  { kind: 'changelog', base: 'https://cdn.jsdelivr.net/gh' },
  { kind: 'changelog', base: 'https://gcore.jsdelivr.net/gh' },
  { kind: 'changelog', base: 'https://testingcf.jsdelivr.net/gh' },
]
const UPDATE_SOURCE_TIMEOUT_MS = 8000

/** GitHub Releases API 源（直连或镜像代理）；优先取最新正式版，全为预发布时回退第一条 */
async function fetchLatestFromApi(base) {
  const res = await fetch(`${base}/repos/${APP_REPO}/releases?per_page=10`, {
    headers: {
      'User-Agent': 'Writer-Assistant-Desktop',
      Accept: 'application/vnd.github+json',
    },
    signal: AbortSignal.timeout(UPDATE_SOURCE_TIMEOUT_MS),
  })
  if (!res.ok) {
    const err = new Error(`HTTP ${res.status}`)
    err.status = res.status
    throw err
  }
  const releases = await res.json()
  if (!Array.isArray(releases) || releases.length === 0) {
    throw new Error('暂无发布记录')
  }
  const latest = releases.find((r) => !r.draft && !r.prerelease) || releases[0]
  return {
    latest: String(latest.tag_name || '').replace(/^v/, ''),
    body: latest.body || '',
    url: latest.html_url || APP_RELEASES_URL,
    publishedAt: latest.published_at || '',
  }
}

/** jsDelivr 仓库 CHANGELOG 源：解析首个「## [x.y.z] - 日期」版本段 */
async function fetchLatestFromChangelog(base) {
  const res = await fetch(`${base}/${APP_CHANGELOG_PATH}`, {
    headers: { 'User-Agent': 'Writer-Assistant-Desktop' },
    signal: AbortSignal.timeout(UPDATE_SOURCE_TIMEOUT_MS),
  })
  if (!res.ok) {
    const err = new Error(`HTTP ${res.status}`)
    err.status = res.status
    throw err
  }
  const text = await res.text()
  const m = text.match(/^## \[(\d+(?:\.\d+)+)\](?:\s*-\s*(\d{4}-\d{2}-\d{2}))?[ \t]*$/m)
  if (!m) throw new Error('CHANGELOG 格式无法解析')
  const rest = text.slice(m.index + m[0].length)
  const next = rest.search(/^## \[/m)
  return {
    latest: m[1],
    body: (next >= 0 ? rest.slice(0, next) : rest).trim(),
    url: APP_RELEASES_URL,
    publishedAt: m[2] || '',
  }
}

/**
 * 拉取最新版本信息：按 UPDATE_SOURCES 顺序尝试，返回首个成功源。
 * 全部失败时按错误类型给出可操作提示（404 仓库有误 / 403 限流 / 其余网络不可达）。
 */
async function checkForUpdates() {
  const failures = []
  for (const src of UPDATE_SOURCES) {
    try {
      const result = src.kind === 'api'
        ? await fetchLatestFromApi(src.base)
        : await fetchLatestFromChangelog(src.base)
      return { ok: true, ...result }
    } catch (err) {
      failures.push({ status: err.status, error: err.message || String(err) })
    }
  }
  if (failures.some((f) => f.status === 404)) {
    return { ok: false, error: `仓库不存在或地址有误（${APP_REPO}）` }
  }
  if (failures.some((f) => f.status === 403)) {
    return { ok: false, error: 'GitHub 接口限流（未登录每 IP 每小时 60 次），请稍后再试' }
  }
  return { ok: false, error: `网络不可达（已尝试 ${UPDATE_SOURCES.length} 个数据源），请检查网络或代理` }
}

module.exports = { checkForUpdates, UPDATE_SOURCES, APP_REPO }
