import { useCallback, useEffect, useRef } from 'react'

interface PollingOptions<T> {
  fetcher: () => Promise<T>
  onSuccess?: (data: T) => void
  onError?: (err: Error) => void
  intervalMs?: number
  skipWhen?: () => boolean
  deps?: unknown[]
}

export interface PollingHandle {
  refresh: () => void
}

const DEFAULT_INTERVAL = 8000
const BASE_BACKOFF = 1000
const MAX_BACKOFF = 15000

/**
 * 通用轮询 Hook：挂载即拉取一次，之后按 intervalMs 周期刷新。
 * - 失败时指数退避重试：1s → 2s → 4s → … → 上限 15s；成功后恢复 intervalMs。
 * - skipWhen 返回 true 时跳过本轮（保留计时器，仅不发起请求）。
 * - deps 变化时重建轮询（重新立即拉取一次）。
 * - 组件卸载时停止计时器并阻止过期回调写入状态。
 */
export function usePolling<T>(opts: PollingOptions<T>): PollingHandle {
  const optsRef = useRef(opts)
  optsRef.current = opts

  const backoffRef = useRef(0)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const activeRef = useRef(false)

  const runOnce = useCallback(async () => {
    const { fetcher, onSuccess, onError, skipWhen } = optsRef.current
    if (skipWhen && skipWhen()) return
    try {
      const data = await fetcher()
      if (!activeRef.current) return
      backoffRef.current = 0
      onSuccess?.(data)
    } catch (e) {
      if (!activeRef.current) return
      onError?.(e instanceof Error ? e : new Error(String(e)))
      backoffRef.current =
        backoffRef.current === 0 ? BASE_BACKOFF : Math.min(backoffRef.current * 2, MAX_BACKOFF)
    }
  }, [])

  const refresh = useCallback(() => {
    void runOnce()
  }, [runOnce])

  useEffect(() => {
    const interval = optsRef.current.intervalMs ?? DEFAULT_INTERVAL
    activeRef.current = true

    // 挂载立即拉取一次
    void runOnce()

    const scheduleNext = () => {
      if (!activeRef.current) return
      const delay = backoffRef.current > 0 ? backoffRef.current : interval
      timerRef.current = setTimeout(() => {
        void runOnce().finally(scheduleNext)
      }, delay)
    }
    timerRef.current = setTimeout(scheduleNext, interval)

    return () => {
      activeRef.current = false
      if (timerRef.current) clearTimeout(timerRef.current)
      timerRef.current = null
    }
    // deps 变化时重建轮询；opts 通过 ref 读取最新值，无需列入依赖
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...(optsRef.current.deps ?? []), optsRef.current.intervalMs])

  return { refresh }
}
