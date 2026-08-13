/**
 * HTTP 客户端封装
 *
 * 自动管理 Token 鉴权和服务器地址。
 * Token 和服务器地址持久化到 localStorage。
 */

const TOKEN_KEY = 'wa_token'
const SERVER_KEY = 'wa_server'
const DEVICE_ID_KEY = 'wa_device_id'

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

export function setAuth(token: string, serverUrl: string, deviceId?: string) {
  try {
    localStorage.setItem(TOKEN_KEY, token)
    localStorage.setItem(SERVER_KEY, serverUrl)
    if (deviceId) localStorage.setItem(DEVICE_ID_KEY, deviceId)
  } catch {}
}

export function clearAuth() {
  try {
    localStorage.removeItem(TOKEN_KEY)
    localStorage.removeItem(SERVER_KEY)
    localStorage.removeItem(DEVICE_ID_KEY)
  } catch {}
}

function getBaseUrl(): string {
  const server = getServerUrl()
  if (!server) throw new Error('未配置服务器地址')
  return server.startsWith('http') ? server : `http://${server}`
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
  const baseUrl = serverUrl.startsWith('http') ? serverUrl : `http://${serverUrl}`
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
  const baseUrl = serverUrl.startsWith('http') ? serverUrl : `http://${serverUrl}`
  const resp = await fetch(`${baseUrl}/api/health`)
  if (!resp.ok) throw new Error(`健康检查失败: ${resp.status}`)
  return resp.json()
}
