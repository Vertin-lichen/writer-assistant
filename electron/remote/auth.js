/**
 * 鉴权工具（电脑端）
 *
 * 负责：
 * 1. 生成配对码（6 位数字，10 分钟过期，显示二维码用）
 * 2. 生成 deviceId（电脑端唯一标识，首次启动生成并持久化）
 * 3. 管理 token（配对成功后存储，用于连服务器和校验手机请求）
 *
 * 注意：服务器端有独立的 auth 实现（在 relay-server 项目中，P3 阶段）。
 * 本模块仅负责电脑端的鉴权状态管理。
 *
 * 安全模型：
 * - 配对码：6 位数字，10 分钟过期，5 次失败锁定
 * - Token：256 位随机 hex，90 天过期，存 electron-store
 * - deviceId：UUID v4，首次启动生成，永久持久化
 */

const crypto = require('crypto')
const { store } = require('../store')

// ===== 配对码 =====

const PAIR_CODE_LENGTH = 6
const PAIR_CODE_TTL_MS = 10 * 60 * 1000   // 10 分钟
const PAIR_CODE_MAX_ATTEMPTS = 5

/**
 * 生成 6 位随机数字配对码
 * @returns {string} 如 "382947"
 */
function generatePairCode() {
  const min = Math.pow(10, PAIR_CODE_LENGTH - 1)
  const max = Math.pow(10, PAIR_CODE_LENGTH) - 1
  return String(Math.floor(min + crypto.randomInt(max - min + 1)))
}

/**
 * 创建配对码并持久化到 store（覆盖旧码）
 * @returns {{ code: string, expiresAt: number, deviceId: string }}
 */
function createPairCode() {
  const code = generatePairCode()
  const expiresAt = Date.now() + PAIR_CODE_TTL_MS
  const deviceId = ensureDeviceId()

  store.set('remotePairCode', { code, expiresAt, deviceId, attempts: 0 })
  return { code, expiresAt, deviceId }
}

/**
 * 校验配对码（不消费，仅检查有效性）
 * @param {string} code
 * @returns {boolean}
 */
function validatePairCode(code) {
  const stored = store.get('remotePairCode')
  if (!stored) return false
  if (Date.now() > stored.expiresAt) return false
  if (stored.attempts >= PAIR_CODE_MAX_ATTEMPTS) return false
  return stored.code === code
}

/**
 * 消费配对码（配对成功后调用，清除配对码并返回 deviceId）
 * @param {string} code
 * @returns {string|null} deviceId，配对码无效返回 null
 */
function consumePairCode(code) {
  if (!validatePairCode(code)) return null
  const stored = store.get('remotePairCode')
  store.delete('remotePairCode')
  return stored.deviceId
}

/**
 * 记录配对码校验失败次数（超过上限锁定）
 */
function recordPairAttempt() {
  const stored = store.get('remotePairCode')
  if (!stored) return
  stored.attempts = (stored.attempts || 0) + 1
  store.set('remotePairCode', stored)
}

// ===== Token =====

const TOKEN_TTL_MS = 90 * 24 * 60 * 60 * 1000  // 90 天

/**
 * 生成 256 位随机 token（hex 编码，64 字符）
 * @returns {string}
 */
function generateToken() {
  return crypto.randomBytes(32).toString('hex')
}

/**
 * 配对成功后生成并存储 token
 * @param {string} deviceId
 * @returns {string} token
 */
function issueToken(deviceId) {
  const token = generateToken()
  store.set('remoteToken', {
    token,
    deviceId,
    issuedAt: Date.now(),
    expiresAt: Date.now() + TOKEN_TTL_MS,
  })
  return token
}

/**
 * 校验 token 有效性
 * @param {string} token
 * @returns {boolean}
 */
function validateToken(token) {
  const stored = store.get('remoteToken')
  if (!stored) return false
  if (Date.now() > stored.expiresAt) return false
  return stored.token === token
}

/**
 * 获取当前 token（供电脑端连服务器用）
 * @returns {{ token: string, deviceId: string }|null}
 */
function getToken() {
  const stored = store.get('remoteToken')
  if (!stored) return null
  if (Date.now() > stored.expiresAt) return null
  return { token: stored.token, deviceId: stored.deviceId }
}

/**
 * 撤销 token（解除配对时调用）
 */
function revokeToken() {
  store.delete('remoteToken')
}

// ===== deviceId =====

/**
 * 确保 deviceId 存在（首次启动生成 UUID v4 并持久化）
 * @returns {string}
 */
function ensureDeviceId() {
  let id = store.get('deviceId')
  if (!id) {
    id = crypto.randomUUID()
    store.set('deviceId', id)
  }
  return id
}

// ===== 远程访问设置 =====

/**
 * 获取远程访问配置（脱敏，不含 token 明文）
 * @returns {Object}
 */
function getRemoteConfig() {
  return {
    deviceId: ensureDeviceId(),
    relayServer: store.get('settings', {}).relayServer || '',
    remoteEnabled: store.get('settings', {}).remoteEnabled || false,
    remoteMode: store.get('settings', {}).remoteMode || 'auto',
    hasToken: !!getToken(),
  }
}

module.exports = {
  // 配对码
  generatePairCode,
  createPairCode,
  validatePairCode,
  consumePairCode,
  recordPairAttempt,
  // Token
  generateToken,
  issueToken,
  validateToken,
  getToken,
  revokeToken,
  // deviceId
  ensureDeviceId,
  // 配置
  getRemoteConfig,
  // 常量
  PAIR_CODE_TTL_MS,
  PAIR_CODE_MAX_ATTEMPTS,
  TOKEN_TTL_MS,
}
