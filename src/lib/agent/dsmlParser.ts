import type { ToolCall } from '@/types'

/**
 * DeepSeek Markup Language 解析器
 *
 * DSML 是 DeepSeek API 在推理模式 + tool_choice=auto 下偶发把工具调用
 * 以全角竖线 XML 文本形式泄漏到 delta.content 的现象。
 * 格式示例：
 * <｜｜DSML｜｜tool_calls>
 * <｜｜DSML｜｜invoke name="delete_card">
 * <｜｜DSML｜｜parameter name="name" string="true">南山别墅</｜｜DSML｜｜parameter>
 * <｜｜DSML｜｜parameter name="reason" string="true">删除重复卡片</｜｜DSML｜｜parameter>
 * </｜｜DSML｜｜invoke>
 * </｜｜DSML｜｜tool_calls>
 *
 * 注：分隔符是 U+FF5C 全角竖线 ｜，不是 ASCII 的 |
 */

const DSML_BLOCK = /<｜｜DSML｜｜tool_calls>([\s\S]*?)<\/｜｜DSML｜｜tool_calls>/g
const DSML_INVOKE = /<｜｜DSML｜｜invoke\s+name="([^"]+)">([\s\S]*?)<\/｜｜DSML｜｜invoke>/g
const DSML_PARAM = /<｜｜DSML｜｜parameter\s+name="([^"]+)"\s+string="(true|false)">([\s\S]*?)<\/｜｜DSML｜｜parameter>/g

export interface ParsedDsml {
  toolCalls: ToolCall[]
  /** 剥离 DSML 块后的纯文本内容 */
  stripped: string
  /** 是否检测到 DSML 格式异常但解析失败 */
  malformed: boolean
}

/**
 * 检测并解析 content 中的 DSML 工具调用块
 * @returns null 表示无 DSML；ParsedDsml 表示已解析
 */
export function parseDsml(content: string): ParsedDsml | null {
  if (!content.includes('<｜｜DSML｜｜')) return null

  const calls: ToolCall[] = []
  let matchCount = 0
  let malformed = false

  // 重置 regex 状态（global 标志的副作用）
  DSML_INVOKE.lastIndex = 0
  DSML_PARAM.lastIndex = 0

  let m: RegExpExecArray | null
  while ((m = DSML_INVOKE.exec(content)) !== null) {
    matchCount++
    const name = m[1]
    const body = m[2]
    const args: Record<string, unknown> = {}

    // 重置内层 regex
    DSML_PARAM.lastIndex = 0
    let pm: RegExpExecArray | null
    while ((pm = DSML_PARAM.exec(body)) !== null) {
      const [, pName, isStr, pVal] = pm
      const trimmedVal = pVal.trim()
      if (isStr === 'true') {
        args[pName] = trimmedVal
      } else {
        // 非字符串参数，尝试 JSON 解析
        try {
          args[pName] = JSON.parse(trimmedVal)
        } catch {
          args[pName] = trimmedVal
        }
      }
    }

    calls.push({
      id: `dsml_${Date.now()}_${matchCount}_${Math.random().toString(36).slice(2, 8)}`,
      type: 'function',
      function: { name, arguments: JSON.stringify(args) },
    })
  }

  // 检测到 DSML 标记但没解析出 invoke → 格式异常
  if (matchCount === 0) malformed = true

  const stripped = content.replace(DSML_BLOCK, '').trim()
  // 重置外层 regex
  DSML_BLOCK.lastIndex = 0

  return { toolCalls: calls, stripped, malformed }
}

/**
 * 快速检测 content 是否包含 DSML 标记（用于流式过程中的早期判断）
 */
export function hasDsmlMarker(content: string): boolean {
  return content.includes('<｜｜DSML｜｜')
}
