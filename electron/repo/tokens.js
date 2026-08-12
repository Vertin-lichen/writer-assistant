// DeepSeek 官方 tokenizer 加载与 token 计数（主进程）
// 资源路径：electron/assets/deepseek_tokenizer/tokenizer.json
// 实现：纯 JS 字节级 BPE（tokenizer-core.js），无任何原生依赖
const { encode, countTokens, getTokenizer } = require('./tokenizer-core')

let loaded = null

/** tokenizer 状态：文件存在且可加载 */
function checkFileExists() {
  return !!getTokenizer()
}

function loadTokenizer() {
  if (loaded === null) loaded = !!getTokenizer()
  return loaded
}

/**
 * 近似估算（tokenizer 文件缺失时的兜底）
 * 按官方文档：1 中文字符 ≈ 0.6 token，1 英文字符 ≈ 0.3 token
 */
function approximateTokens(text) {
  if (!text) return 0
  let cjk = 0
  let other = 0
  for (const ch of text) {
    if (/[　-鿿＀-￯぀-ヿ가-힯]/.test(ch)) cjk++
    else other++
  }
  return Math.ceil(cjk * 0.6 + other / 4)
}

async function countTextTokens(text) {
  if (!text) return 0
  const c = countTokens(text)
  return c >= 0 ? c : approximateTokens(text)
}

/**
 * 累加 messages 的 token 数（分项）
 * 口径与 DeepSeek API usage 对齐：prompt = system + user + tool + tools schema；completion = reasoning + output
 * - system/user/tool: content 计入 input
 * - assistant: content 计入 output, reasoning_content 计入 reasoning, tool_calls 计入 output
 */
async function countMessagesTokens(messages) {
  let input = 0
  let reasoning = 0
  let output = 0

  for (const m of messages || []) {
    const content = typeof m.content === 'string' ? m.content : (m.content || '')

    if (m.role === 'user' || m.role === 'system') {
      input += await countTextTokens(content)
    } else if (m.role === 'assistant') {
      output += await countTextTokens(content || '')
      if (m.reasoning_content) reasoning += await countTextTokens(m.reasoning_content)
      if (m.tool_calls) {
        for (const tc of m.tool_calls) {
          output += await countTextTokens(JSON.stringify(tc))
        }
      }
    } else if (m.role === 'tool') {
      input += await countTextTokens(content)
    }
  }

  return { input, reasoning, output, total: input + reasoning + output }
}

/**
 * 完整请求体计数（TokenBar 用）：
 * payload = { systemPrompt?: string, messages?: [...], tools?: ToolDefinition[] }
 * 返回 { input, reasoning, output, tools, system, total }
 * total = input + reasoning + output（input 已含 system 与 tools）
 */
async function countRequestTokens(payload = {}) {
  const { systemPrompt, messages, tools } = payload
  const system = await countTextTokens(systemPrompt || '')
  const toolsTokens = tools && tools.length > 0
    ? await countTextTokens(JSON.stringify(tools))
    : 0
  const msgs = await countMessagesTokens(messages || [])
  return {
    input: msgs.input + system + toolsTokens,
    reasoning: msgs.reasoning,
    output: msgs.output,
    tools: toolsTokens,
    system,
    total: msgs.input + system + toolsTokens + msgs.reasoning + msgs.output,
  }
}

function registerTokensIpc(ipcMain) {
  ipcMain.handle('tokens:count', async (event, text) => {
    return await countTextTokens(text || '')
  })

  ipcMain.handle('tokens:countMessages', async (event, messages) => {
    return await countMessagesTokens(messages || [])
  })

  ipcMain.handle('tokens:countRequest', async (event, payload) => {
    return await countRequestTokens(payload || {})
  })

  ipcMain.handle('tokens:status', async () => {
    return { loaded: loadTokenizer(), hasFile: checkFileExists() }
  })
}

module.exports = {
  registerTokensIpc,
  countTokens: countTextTokens,
  countMessagesTokens,
  countRequestTokens,
  loadTokenizer,
  checkFileExists,
}
