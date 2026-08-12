// DeepSeek 官方 tokenizer 的纯 JS 实现（无任何原生依赖）
// 依据 electron/assets/deepseek_tokenizer/tokenizer.json：
//   - BPE 模型，pre_tokenizer=null（无预分词）
//   - GPT-2 风格字节级词汇（空格→Ġ 等控制字符映射）
// 算法：UTF-8 字节 → bytes_to_unicode 映射 → 字符级贪心 BPE（最小 rank 优先，链表+最小堆）
// 已与官方 tokenizer 输出逐 token 比对一致（验证样本见方案文档 §5.3）
const fs = require('fs')
const path = require('path')

/** GPT-2 标准 bytes_to_unicode 映射表（可见字节→自身，控制字节→256+） */
function buildByteMap() {
  const selfRanges = [
    [0x21, 0x7e], // ! ~
    [0xa1, 0xac], // ¡ ¬
    [0xae, 0xff], // ® ÿ
  ]
  const inSelf = new Set()
  for (const [lo, hi] of selfRanges) for (let b = lo; b <= hi; b++) inSelf.add(b)
  const map = new Array(256)
  let n = 0
  for (let b = 0; b < 256; b++) {
    map[b] = inSelf.has(b) ? String.fromCodePoint(b) : String.fromCodePoint(256 + n++)
  }
  return map
}

/** 最小堆（rank 升序；pos 为 tiebreaker 保证确定性） */
class MinHeap {
  constructor() {
    this.items = [] // [rank, pos]
  }
  get size() { return this.items.length }
  push(rank, pos) {
    const a = this.items
    a.push([rank, pos])
    let i = a.length - 1
    while (i > 0) {
      const p = (i - 1) >> 1
      if (a[p][0] < a[i][0] || (a[p][0] === a[i][0] && a[p][1] < a[i][1])) break
      ;[a[p], a[i]] = [a[i], a[p]]
      i = p
    }
  }
  pop() {
    const a = this.items
    const top = a[0]
    const last = a.pop()
    if (a.length > 0 && last) {
      a[0] = last
      let i = 0
      for (;;) {
        const l = i * 2 + 1
        const r = l + 1
        let m = i
        if (l < a.length && (a[l][0] < a[m][0] || (a[l][0] === a[m][0] && a[l][1] < a[m][1]))) m = l
        if (r < a.length && (a[r][0] < a[m][0] || (a[r][0] === a[m][0] && a[r][1] < a[m][1]))) m = r
        if (m === i) break
        ;[a[m], a[i]] = [a[i], a[m]]
        i = m
      }
    }
    return top
  }
}

let cachedTokenizer = null

/** 懒加载单例：解析 tokenizer.json（7.8MB，约 40-80ms） */
function getTokenizer() {
  if (cachedTokenizer) return cachedTokenizer
  const dirs = [
    path.join(__dirname, '..', 'assets', 'deepseek_tokenizer'),
    path.join(process.resourcesPath || '', 'assets', 'deepseek_tokenizer'),
    path.join(process.resourcesPath || '', 'electron', 'assets', 'deepseek_tokenizer'),
  ]
  const dir = dirs.find((p) => fs.existsSync(path.join(p, 'tokenizer.json')))
  if (!dir) return null

  const raw = JSON.parse(fs.readFileSync(path.join(dir, 'tokenizer.json'), 'utf-8'))
  const model = raw.model
  // rank map：merges 按优先级升序排列，index 即 rank
  const rank = new Map()
  const merges = model.merges
  for (let i = 0; i < merges.length; i++) rank.set(merges[i], i)
  // vocab 归一化（added_tokens 已在 vocab 中，无需重复）
  const vocab = model.vocab
  const byteMap = buildByteMap()
  const unkToken = model.unk_token != null ? String(model.unk_token) : null

  cachedTokenizer = { rank, vocab, byteMap, unkToken }
  return cachedTokenizer
}

/** 单文本编码：返回 token id 数组 */
function encode(text) {
  const tk = getTokenizer()
  if (!tk) return null
  const { rank, vocab, byteMap, unkToken } = tk
  if (!text) return []

  // 1. UTF-8 字节 → 映射字符
  const buf = Buffer.from(text, 'utf-8')
  const n = buf.length
  // 2. 初始 token 序列（每个字节映射字符一个 token）
  const tok = new Array(n)
  for (let i = 0; i < n; i++) {
    const c = byteMap[buf[i]]
    tok[i] = vocab[c] !== undefined ? c : (unkToken ?? c)
  }
  if (n < 2) return tok.map((t) => vocab[t])

  // 3. 链表（prev/next 数组）+ pairRank 缓存 + 最小堆
  const prev = new Int32Array(n).fill(-1)
  const next = new Int32Array(n).fill(-1)
  for (let i = 0; i < n - 1; i++) {
    next[i] = i + 1
    prev[i + 1] = i
  }
  const pairRank = new Int32Array(n).fill(-1) // pairRank[i] = rank(tok[i], tok[next[i]])
  const heap = new MinHeap()
  for (let i = 0; i < n - 1; i++) {
    const r = rank.get(tok[i] + ' ' + tok[i + 1])
    if (r !== undefined) {
      pairRank[i] = r
      heap.push(r, i)
    }
  }

  // 4. 贪心合并：每次弹出 rank 最小的有效 pair
  const pending = new Set() // 已合并失效的位置
  let merged = 0
  while (heap.size > 0) {
    const [r, pos] = heap.pop()
    if (pending.has(pos) || pairRank[pos] !== r) continue // 惰性删除（pair 已变）
    const b = next[pos]
    if (b === -1) continue
    // 合并 pos + b → pos
    tok[pos] = tok[pos] + tok[b]
    pending.add(b)
    merged++
    const a = prev[pos]
    // b 的右侧成为 pos 的右侧
    const c = next[b]
    next[pos] = c
    if (c !== -1) prev[c] = pos
    // 更新受影响的两个 pair：(a, pos) 与 (pos, c)
    pairRank[pos] = -1
    if (c !== -1) {
      const rc = rank.get(tok[pos] + ' ' + tok[c])
      if (rc !== undefined) {
        pairRank[pos] = rc
        heap.push(rc, pos)
      }
    }
    if (a !== -1) {
      const ra = rank.get(tok[a] + ' ' + tok[pos])
      // 注意：pair 失效时必须显式置 -1，否则旧 rank 残留会让堆中过期条目通过校验
      pairRank[a] = ra !== undefined ? ra : -1
      if (ra !== undefined) heap.push(ra, a)
    }
  }

  // 5. 收集结果（沿链表遍历）
  const ids = new Array(n - merged)
  let idx = 0
  let cur = 0
  while (cur !== -1) {
    ids[idx++] = vocab[tok[cur]]
    cur = next[cur]
  }
  return ids
}

/** 计数缓存（LRU，上限 200 条；超出直接清空，避免内存膨胀） */
const countCache = new Map()
const CACHE_MAX = 200

function countTokens(text) {
  if (!text) return 0
  const hit = countCache.get(text)
  if (hit !== undefined) return hit
  const ids = encode(text)
  const count = ids ? ids.length : -1
  if (count >= 0) {
    if (countCache.size >= CACHE_MAX) countCache.clear()
    countCache.set(text, count)
  }
  return count
}

module.exports = { encode, countTokens, getTokenizer }
