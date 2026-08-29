/**
 * HTTP 客户端封装
 *
 * 自动管理 Token 鉴权和服务器地址。
 * Token 和服务器地址持久化到 localStorage。
 */

const TOKEN_KEY = 'wa_token'
const SERVER_KEY = 'wa_server'
const DEVICE_ID_KEY = 'wa_device_id'
const LAN_IP_KEY = 'wa_lan_ip'
const RELAY_URL_KEY = 'wa_relay_url'

export function getToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY)
  } catch {
    return null
  }
}

export function getServerUrl(): string | null {
  try {
    return localStorage.getItem(SERVER_KEY)
  } catch {
    return null
  }
}

export function getDeviceId(): string | null {
  try {
    return localStorage.getItem(DEVICE_ID_KEY)
  } catch {
    return null
  }
}

/** 电脑内网 IPv4（配对时由 /api/pair 下发）。存在时优先走局域网直连。 */
export function getLanIp(): string | null {
  try {
    return localStorage.getItem(LAN_IP_KEY)
  } catch {
    return null
  }
}

/** 中转服务器 HTTPS 地址（配对时由 /api/pair 下发）。在家扫局域网码配对也能记住中转地址，离家自动切中转。 */
export function getRelayUrl(): string | null {
  try {
    return localStorage.getItem(RELAY_URL_KEY)
  } catch {
    return null
  }
}

export function setAuth(
  token: string,
  serverUrl: string,
  deviceId?: string,
  lanIp?: string,
  relayUrl?: string,
) {
  try {
    localStorage.setItem(TOKEN_KEY, token)
    localStorage.setItem(SERVER_KEY, serverUrl)
    if (deviceId) localStorage.setItem(DEVICE_ID_KEY, deviceId)
    // lanIp / relayUrl 缺失时保留旧值（向后兼容）；显式传入 null/'' 才清除
    if (lanIp !== undefined) {
      if (lanIp) localStorage.setItem(LAN_IP_KEY, lanIp)
      else localStorage.removeItem(LAN_IP_KEY)
    }
    if (relayUrl !== undefined) {
      if (relayUrl) localStorage.setItem(RELAY_URL_KEY, relayUrl)
      else localStorage.removeItem(RELAY_URL_KEY)
    }
  } catch {}
}

export function clearAuth() {
  try {
    localStorage.removeItem(TOKEN_KEY)
    localStorage.removeItem(SERVER_KEY)
    localStorage.removeItem(DEVICE_ID_KEY)
    localStorage.removeItem(LAN_IP_KEY)
    localStorage.removeItem(RELAY_URL_KEY)
  } catch {}
}

/**
 * 规范化服务器地址：统一为 origin（协议 + 主机 + 端口），丢弃路径。
 * 用户常把 PWA 页面地址（如 https://relay.example.com/test/）误填为服务器地址，
 * 导致 /api/pair 变成 /test//api/pair 被 nginx 静态目录返回 404。这里剥掉 /test 等路径。
 */
export function normalizeServerUrl(raw: string): string {
  let s = (raw || '').trim()
  if (!s) return s
  if (!/^https?:\/\//i.test(s)) s = `http://${s}`
  try {
    const u = new URL(s)
    return `${u.protocol}//${u.host}`
  } catch {
    return s
  }
}

function getBaseUrl(): string {
  const server = getServerUrl()
  if (!server) throw new Error('未配置服务器地址')
  return normalizeServerUrl(server)
}

/**
 * GET 请求
 */
export async function get<T>(path: string): Promise<T> {
  const token = getToken()
  if (!token) throw new Error('未配对，请先配对连接')

  const resp = await fetch(`${getBaseUrl()}${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  })

  if (resp.status === 401) {
    clearAuth()
    throw new Error('Token 失效，请重新配对')
  }

  if (!resp.ok) {
    const err = await resp.json().catch(() => ({ error: `HTTP ${resp.status}` }))
    throw new Error(err.error || `请求失败: ${resp.status}`)
  }

  return resp.json()
}

/**
 * POST 请求
 */
export async function post<T>(path: string, body?: unknown): Promise<T> {
  const token = getToken()
  if (!token) throw new Error('未配对，请先配对连接')

  const resp = await fetch(`${getBaseUrl()}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: body ? JSON.stringify(body) : undefined,
  })

  if (resp.status === 401) {
    clearAuth()
    throw new Error('Token 失效，请重新配对')
  }

  if (!resp.ok) {
    const err = await resp.json().catch(() => ({ error: `HTTP ${resp.status}` }))
    throw new Error(err.error || `请求失败: ${resp.status}`)
  }

  return resp.json()
}

/**
 * 配对（无需 Token）
 */
export async function pair(serverUrl: string, code: string) {
  const baseUrl = normalizeServerUrl(serverUrl)
  const resp = await fetch(`${baseUrl}/api/pair`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code }),
  })

  if (!resp.ok) {
    const err = await resp.json().catch(() => ({ error: `配对失败: ${resp.status}` }))
    throw new Error(err.error || '配对失败')
  }

  return resp.json()
}

/**
 * 健康检查（无需 Token）
 */
export async function checkHealth(serverUrl: string) {
  const baseUrl = normalizeServerUrl(serverUrl)
  const resp = await fetch(`${baseUrl}/api/health`)
  if (!resp.ok) throw new Error(`健康检查失败: ${resp.status}`)
  return resp.json()
}
