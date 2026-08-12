/**
 * WebSocket 事件协议
 *
 * 用于手机 PWA ↔ 服务器 ↔ 电脑端作家助手之间的实时消息通信。
 * 所有 WS 消息采用统一信封格式，支持消息序号（seq）用于断线重连续传。
 *
 * 设计原则：
 * - 与现有 runWritingLoop 回调机制对齐（onContent → chat_chunk 等）
 * - 支持流式 AI 输出（chat_chunk / reasoning_chunk）
 * - 支持工具循环事件（tool_call / tool_result / chapter_created）
 * - 支持断线重连（replay_req / replay_resp）
 * - 支持心跳保活（ping / pong）
 */

// ===== 事件类型常量 =====

const EventType = {
  // 客户端 → 电脑（请求类）
  CHAT_START: 'chat_start',           // 手机发起对话
  WRITING_START: 'writing_start',     // 手机发起创作
  ABORT: 'abort',                     // 中断当前生成
  REPLAY_REQ: 'replay_req',           // 请求重放缺失消息

  // 电脑 → 客户端（流式输出类）
  CHAT_CHUNK: 'chat_chunk',           // AI 正文增量
  REASONING_CHUNK: 'reasoning_chunk', // 思考过程增量
  CHAT_DONE: 'chat_done',             // 流式结束
  ERROR: 'error',                     // 错误

  // 电脑 → 客户端（工具循环类）
  TOOL_CALL: 'tool_call',             // AI 调用工具
  TOOL_RESULT: 'tool_result',         // 工具返回结果
  CHAPTER_CREATED: 'chapter_created', // 章节已创建
  METRICS: 'metrics',                 // 性能指标（tok/s 等）

  // 心跳与控制
  PING: 'ping',
  PONG: 'pong',

  // 断线重连
  REPLAY_RESP: 'replay_resp',         // 服务器回放缺失消息

  // 状态通知
  STATUS: 'status',                   // 电脑端状态变更（如 API Key 失效）
}

// ===== 事件信封格式 =====

/**
 * @typedef {Object} MessageEnvelope
 * @property {string} type        - 事件类型（见 EventType）
 * @property {number} seq         - 消息序号（单调递增，每会话独立）
 * @property {string} sessionId   - 会话 ID（对话或创作会话）
 * @property {Object} data        - 事件数据（结构因 type 而异）
 * @property {number} timestamp   - 发送时间戳（ms）
 */

// ===== 序号生成器 =====

/**
 * 每会话独立的序号计数器。
 * 用于断线重连时客户端发送 replay_req { fromSeq }，服务器从缓冲回放缺失消息。
 */
class SeqCounter {
  constructor(start = 0) {
    this._seq = start
  }
  next() {
    return ++this._seq
  }
  current() {
    return this._seq
  }
}

// ===== 消息工厂与解析 =====

/**
 * 创建事件消息（信封）
 * @param {string} type      - 事件类型
 * @param {string} sessionId - 会话 ID
 * @param {Object} data      - 事件数据
 * @param {number} seq       - 消息序号（来自 SeqCounter）
 * @returns {MessageEnvelope}
 */
function createEvent(type, sessionId, data, seq) {
  return {
    type,
    seq,
    sessionId,
    data,
    timestamp: Date.now(),
  }
}

/**
 * 解析 WS 原始消息为信封对象
 * @param {string|Buffer} raw - WS 收到的原始消息
 * @returns {MessageEnvelope|null} 解析失败返回 null
 */
function parseEvent(raw) {
  try {
    const str = typeof raw === 'string' ? raw : raw.toString('utf-8')
    const obj = JSON.parse(str)
    if (!obj || typeof obj.type !== 'string') return null
    return obj
  } catch {
    return null
  }
}

/**
 * 序列化事件为 WS 发送字符串
 * @param {MessageEnvelope} event
 * @returns {string}
 */
function serializeEvent(event) {
  return JSON.stringify(event)
}

// ===== 事件数据结构定义（文档参考，实际用 Object）=====

/**
 * chat_start.data: { text: string, searchEnabled?: boolean }
 * writing_start.data: { text: string, novelId: string, mode: 'writing'|'instruction', searchEnabled?: boolean }
 * chat_chunk.data: { content: string }
 * reasoning_chunk.data: { content: string }
 * tool_call.data: { name: string, args: Object, callId: string }
 * tool_result.data: { name: string, result: string, callId: string }
 * chapter_created.data: { chapterId: string, title: string }
 * metrics.data: { tokensPerSecond?: number, completionTokens?: number, promptTokens?: number, reasoningTokens?: number, durationMs?: number, firstTokenMs?: number, model?: string }
 * chat_done.data: { finalContent: string }
 * error.data: { message: string, code?: string }
 * replay_req.data: { fromSeq: number }
 * replay_resp.data: { messages: MessageEnvelope[] }
 * status.data: { code: string, message: string }
 */

module.exports = {
  EventType,
  SeqCounter,
  createEvent,
  parseEvent,
  serializeEvent,
}
