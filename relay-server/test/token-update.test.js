/**
 * 中转配对协议 · 端到端验证（本地跑，无需手机/VPS）
 *
 * 场景 A（死锁修复核心）：全新未配对电脑以占位 token 连入 relay →
 *   手机经 HTTPS POST /api/pair 被转发到该电脑 → 电脑签发正式 token 并
 *   【先】token_update（正式 token）【再】回 http_response（与桌面端
 *   server.js handlePair → notifyTokenRotated → sendJson 时序一致）→
 *   电脑收到 token_update_ack → 手机携正式 token 连 WS 成成（修复前
 *   未配对电脑不连接 → 配对直接 503「电脑离线」死锁）。
 *
 * 场景 B（token 轮换）：已配对电脑携旧 token 在线 → 手机再次配对轮换 token →
 *   在线同步新 token + ack → 新 token 可连、旧 token 被 4002 拒。
 *
 * 场景 C（兜底重连）：模拟旧版 relay（不回 ack）时电脑端的替代路径 ——
 *   断开旧连接、直接以新 token 重新登记 → 手机可连（协议层验证）。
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
const PLACEHOLDER = 'unpaired-test000'
const OLD_TOKEN = 'a'.repeat(64)
const NEW_TOKEN = 'b'.repeat(64)

function connectWs(token, role = 'pc', deviceId = DEVICE_ID) {
  return new WebSocket(`${WS_BASE}?token=${encodeURIComponent(token)}&role=${role}&deviceId=${encodeURIComponent(deviceId)}`)
}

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

/** 模拟桌面端电脑收到转发配对请求后的行为：先 token_update(新token) 再 http_response */
function fakePairResponder(pc, newToken) {
  return new Promise((resolve) => {
    const onMessage = (raw) => {
      const msg = JSON.parse(raw.toString())
      if (msg.type !== 'http_request' || msg.data.path !== '/api/pair') return
      pc.send(JSON.stringify({ type: 'token_update', token: newToken }))
      pc.send(JSON.stringify({
        type: 'http_response',
        data: { requestId: msg.data.requestId, status: 200, body: { token: newToken, deviceId: DEVICE_ID } },
      }))
      pc.removeListener('message', onMessage)
      resolve()
    }
    pc.on('message', onMessage)
  })
}

function waitAck(pc) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('未收到 token_update_ack')), 5000)
    const onMessage = (raw) => {
      const msg = JSON.parse(raw.toString())
      if (msg.type !== 'token_update_ack') return
      clearTimeout(t)
      pc.removeListener('message', onMessage)
      resolve()
    }
    pc.on('message', onMessage)
  })
}

async function healthPcConnected() {
  const r = await fetch(`${BASE}/api/health`)
  const j = await r.json()
  return j.pcConnected
}

async function pairViaHttp() {
  const resp = await fetch(`${BASE}/api/pair`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: '123456' }),
  })
  return { status: resp.status, body: await resp.json() }
}

async function main() {
  console.log(`[test] 启动 relay-server (:${PORT}) ...`)
  const relay = spawn(process.execPath, [path.join(__dirname, '..', 'src', 'index.js')], {
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  relay.stdout.on('data', (d) => process.stdout.write(`[relay] ${d}`))
  relay.stderr.on('data', (d) => process.stderr.write(`[relay!] ${d}`))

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

  let failed = 0
  const step = (name, err) => {
    if (err) { failed++; console.error(`  ✗ ${name}: ${err}`) }
    else console.log(`  ✓ ${name}`)
  }

  try {
    // ===== 场景 A：占位连接 + 首次中转配对（死锁修复） =====
    console.log('\n[场景 A] 未配对电脑占位连接 → 手机经中转首次配对')
    const pcA = connectWs(PLACEHOLDER)
    await waitOpen(pcA, 'PC(占位)')
    step('未配对电脑以占位身份连入 relay')

    step('relay pcConnected=1（配对可转发的前提）', (await healthPcConnected()) === 1 ? null : '实际=' + (await healthPcConnected()))

    const ackA = waitAck(pcA)
    const respondedA = fakePairResponder(pcA, NEW_TOKEN)
    const pairA = await pairViaHttp()
    step('配对 HTTP 200（修复前此处 503 电脑离线）', pairA.status === 200 && pairA.body.token === NEW_TOKEN ? null : `HTTP ${pairA.status} ${JSON.stringify(pairA.body)}`)
    await respondedA
    await ackA
    step('电脑端收到 token_update_ack（占位登记已被正式 token 替换）')

    const mobA = connectWs(NEW_TOKEN, 'mobile')
    await waitOpen(mobA, 'mobile(正式token)')
    step('手机携正式 token 连接成功')
    mobA.close()

    const mobA2 = connectWs(PLACEHOLDER, 'mobile')
    const rA2 = await waitClose(mobA2, 'mobile(占位token)')
    step('占位 token 已失效（4002 拒绝）', rA2.code === 4002 ? null : `实际 code=${rA2.code}`)
    pcA.close()

    // ===== 场景 B：已配对电脑 token 轮换（在线同步 + ack） =====
    console.log('\n[场景 B] 已配对电脑 token 轮换（在线同步）')
    const pcB = connectWs(OLD_TOKEN)
    await waitOpen(pcB, 'PC(旧token)')
    step('电脑携旧 token 连入')

    const ackB = waitAck(pcB)
    const respondedB = fakePairResponder(pcB, NEW_TOKEN)
    const pairB = await pairViaHttp()
    step('再次配对成功、新 token 下发', pairB.status === 200 && pairB.body.token === NEW_TOKEN ? null : `HTTP ${pairB.status}`)
    await respondedB
    await ackB
    step('收到轮换 ack')

    const mobB = connectWs(NEW_TOKEN, 'mobile')
    await waitOpen(mobB, 'mobile(新token)')
    step('手机携新 token 连接成功（无 4002 窗口）')
    mobB.close()

    const mobB2 = connectWs(OLD_TOKEN, 'mobile')
    const rB2 = await waitClose(mobB2, 'mobile(旧token)')
    step('旧 token 被 4002 正确拒绝', rB2.code === 4002 ? null : `实际 code=${rB2.code}`)
    pcB.close()

    // ===== 场景 C：兜底重连（模拟旧版 relay 无 ack 时电脑端的替代路径） =====
    console.log('\n[场景 C] 兜底路径：断开重连以新 token 重新登记')
    const pcC1 = connectWs(OLD_TOKEN)
    await waitOpen(pcC1, 'PC(旧token)')
    pcC1.close() // 模拟旧版 relay 不回 ack → 电脑端 forceReconnect：断开旧连接
    await new Promise((r) => setTimeout(r, 300))

    const pcC2 = connectWs(NEW_TOKEN) // 以新 token 重新登记
    await waitOpen(pcC2, 'PC(新token重连)')
    step('电脑以新 token 重连登记')

    const mobC = connectWs(NEW_TOKEN, 'mobile')
    await waitOpen(mobC, 'mobile(新token)')
    step('手机携新 token 连接成功（兜底路径有效）')
    mobC.close()
    pcC2.close()

    console.log(failed === 0 ? '\n[test] 全部通过 ✓' : `\n[test] ${failed} 项失败 ✗`)
    process.exitCode = failed === 0 ? 0 : 1
  } catch (err) {
    console.error('\n[test] 失败:', err.message)
    process.exitCode = 1
  } finally {
    relay.kill()
  }
}

main()
