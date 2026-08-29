/**
 * 远程访问 URL 规范化工具
 *
 * 中转地址在设置中按 WS 形式存储（wss://host），而手机端页面 / 二维码 / 配对响应
 * 需要 HTTPS 形式；此处统一转换并剥掉路径，只保留 origin。
 */

/**
 * 任意形式的中转地址 → HTTPS origin
 * - wss://host → https://host；ws://host → http://host
 * - 裸域名默认补 https://
 * - 剥掉路径（如误填的 /test）
 * @param {string} raw
 * @returns {string} 规范化 origin；无法解析返回 ''
 */
function toHttpsOrigin(raw) {
  let s = String(raw || '').trim()
  if (!s) return ''
  s = s.replace(/^wss:\/\//i, 'https://').replace(/^ws:\/\//i, 'http://')
  if (!/^https?:\/\//i.test(s)) s = `https://${s}`
  try {
    const u = new URL(s)
    return `${u.protocol}//${u.host}`
  } catch {
    return ''
  }
}

module.exports = { toHttpsOrigin }
