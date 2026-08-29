/**
 * token_update 在线轮换 · 端到端验证（本地跑，无需手机/VPS）
 *
 * 复现真实配对时序（修复"配对成功但连接被 4002 拒"的核心路径）：
 *   1. PC 携旧 token 连入 relay（role=pc）
 *   2. 手机经 HTTPS POST /api/pair {code} → relay 转发 http_request 给 PC
 *   3. PC【先】发 token_update(新 token)【再】回 http_response（与桌面端
 *      server.js handlePair → notifyTokenRotated → sendJson 的顺序一致）
 *   4. 手机拿到配对响应后携新 token 连 WS → 应当成功（修复前此处 4002）
 *   5. 旧 token 再连 → 应当仍被 4002 拒绝
 *
 * 运行：node test/token-update.test.js（需先存在 src/config.js，端口默认 17599）
 */

const { spawn } = require('child_process')
const path = require('path')
const WebSocket = require('ws')

const PORT = require('../src/config').port
const BASE = `http://localhost:${PORT}`
const WS_BASE = `ws://localhost:${PORT}/connect`

const DEVICE_ID = 'test-device-0001'
const OLD_TOKEN = 'a'.repeat(64)
const NEW_TOKEN = 'b'.repeat(64)

function waitOpen(ws, label) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`${label} 连接超时`)), 5000)
    ws.on('open', () => { clearTimeout(t); resolve() })
    ws.on('error', (e) => { clearTimeout(t); reject(new Error(`${label}: ${e.message}`)) })
  })
}

function waitClose(ws, label) {
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve({ code: null, label }), 5000)
    ws.on('close', (code) => { clearTimeout(t); resolve({ code }) })
    ws.on('open', () => { /* 意外成功也等 close */ })
  })
}

async function main() {
  console.log(`[test] 启动 relay-server (:${PORT}) ...`)
  const relay = spawn(process.execPath, [path.join(__dirname, '..', 'src', 'index.js')], {
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  relay.stdout.on('data', (d) => process.stdout.write(`[relay] ${d}`))
  relay.stderr.on('data', (d) => process.stderr.write(`[relay!] ${d}`))

  // 等健康检查就绪
  let ready = false
  for (let i = 0; i < 40 && !ready; i++) {
    try {
      const r = await fetch(`${BASE}/api/health`)
      ready = r.ok
    } catch { /* not yet */ }
    if (!ready) await new Promise((r) => setTimeout(r, 250))
  }
  if (!ready) throw new Error('relay-server 未就绪')
  console.log('[test] relay-server 就绪')

  try {
    // 1) PC 携旧 token 连入
    const pc = new WebSocket(`${WS_BASE}?token=${OLD_TOKEN}&role=pc&deviceId=${DEVICE_ID}`)
    await waitOpen(pc, 'PC')
    console.log('[test] 1) PC 携旧 token 连入 ✓')

    // PC 侧：收到 /api/pair 转发请求时，先 token_update 再 http_response（与桌面端时序一致）
    const pairResponded = new Promise((resolve) => {
      pc.on('message', (raw) => {
        const msg = JSON.parse(raw.toString())
        if (msg.type !== 'http_request' || msg.data.path !== '/api/pair') return
        pc.send(JSON.stringify({ type: 'token_update', token: NEW_TOKEN }))
        pc.send(JSON.stringify({
          type: 'http_response',
          data: {
            requestId: msg.data.requestId,
            status: 200,
            body: { token: NEW_TOKEN, deviceId: DEVICE_ID, lanIp: '192.168.1.100', relayUrl: 'https://relay.local' },
          },
        }))
        resolve()
      })
    })

    // 2) 手机经 HTTPS 配对
    const pairResp = await fetch(`${BASE}/api/pair`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: '123456' }),
    })
    const pairBody = await pairResp.json()
    if (pairResp.status !== 200 || pairBody.token !== NEW_TOKEN) {
      throw new Error(`配对响应异常: HTTP ${pairResp.status} ${JSON.stringify(pairBody)}`)
    }
    await pairResponded
    console.log('[test] 2) 手机经 HTTPS 配对，拿到新 token ✓')

    // 3) 手机携新 token 连 WS（修复前此处 4002）
    const mobileNew = new WebSocket(`${WS_BASE}?token=${NEW_TOKEN}&role=mobile&deviceId=${DEVICE_ID}`)
    await waitOpen(mobileNew, 'mobile(新token)')
    console.log('[test] 3) 手机携新 token 连接成功（无 4002）✓')
    mobileNew.close()

    // 4) 旧 token 应被拒
    const mobileOld = new WebSocket(`${WS_BASE}?token=${OLD_TOKEN}&role=mobile&deviceId=${DEVICE_ID}`)
    const oldResult = await waitClose(mobileOld, 'mobile(旧token)')
    if (oldResult.code !== 4002) throw new Error(`旧 token 应被 4002 拒绝，实际 code=${oldResult.code}`)
    console.log('[test] 4) 旧 token 仍被 4002 正确拒绝 ✓')

    console.log('\n[test] 全部通过：token 在线轮换时序验证 OK')
    process.exitCode = 0
  } catch (err) {
    console.error('\n[test] 失败:', err.message)
    process.exitCode = 1
  } finally {
    relay.kill()
  }
}

main()
