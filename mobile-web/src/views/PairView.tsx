import { useState, useEffect, useRef } from 'react'
import { pair, setAuth } from '../api/client'

interface Props {
  onPaired: () => void
}

export function PairView({ onPaired }: Props) {
  const [serverUrl, setServerUrl] = useState('')
  const [code, setCode] = useState('')
  const [loading, setLoading] = useState(false)
  const [autoPairing, setAutoPairing] = useState(false)
  const [error, setError] = useState('')
  const autoTriedRef = useRef(false)

  /** 扫码进入：#code=xxxxxx → 以当前 origin 为服务器地址自动配对（零输入） */
  useEffect(() => {
    if (autoTriedRef.current) return
    const m = window.location.hash.match(/code=(\d{6})/)
    if (!m) return
    autoTriedRef.current = true
    // 用掉即清，避免之后重新进入配对页时拿已消费的码反复重试
    try { history.replaceState(null, '', window.location.pathname) } catch { /* noop */ }

    const scannedCode = m[1]
    setCode(scannedCode)
    setAutoPairing(true)
    setError('')
    pair(window.location.origin, scannedCode)
      .then((result) => {
        setAuth(result.token, window.location.origin, result.deviceId, result.lanIp || '', result.relayUrl || '')
        onPaired()
      })
      .catch((err) => {
        // 回退手动表单（配对码已预填，服务器地址预填扫码页 origin，通常无需修改）
        setAutoPairing(false)
        setServerUrl(window.location.origin)
        setError(err instanceof Error ? err.message : '扫码配对失败，请手动输入')
      })
  }, [onPaired])

  const handlePair = async () => {
    if (!serverUrl.trim() || !code.trim()) {
      setError('请填写服务器地址和配对码')
      return
    }

    setLoading(true)
    setError('')

    try {
      const result = await pair(serverUrl.trim(), code.trim())
      // C1：配对时一并持久化电脑内网 IP（lanIp）与中转地址（relayUrl），
      // 在家优先走局域网直连、离家自动切中转
      setAuth(result.token, serverUrl.trim(), result.deviceId, result.lanIp || '', result.relayUrl || '')
      onPaired()
    } catch (err) {
      setError(err instanceof Error ? err.message : '配对失败')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="flex flex-col h-full bg-primary items-center justify-center px-6">
      <div className="text-white text-center mb-8">
        <div className="text-4xl mb-3">✍️</div>
        <h1 className="text-xl font-medium">作家助手</h1>
        <p className="text-sm text-white/70 mt-1">手机端创作工具</p>
      </div>

      <div className="w-full max-w-sm bg-white rounded-2xl p-6 space-y-4">
        {autoPairing ? (
          <div className="text-center py-4 space-y-2">
            <div className="animate-spin inline-block w-6 h-6 border-2 border-primary border-t-transparent rounded-full" />
            <p className="text-sm text-gray-600">扫码配对中...</p>
            <p className="text-xs text-gray-400">正在连接电脑端作家助手</p>
          </div>
        ) : (
          <>
            <div>
              <label className="text-sm text-gray-600 mb-1.5 block">服务器地址</label>
              <input
                type="text"
                value={serverUrl}
                onChange={(e) => setServerUrl(e.target.value)}
                placeholder="如 https://relay.example.com"
                className="w-full px-3 py-2.5 border border-gray-300 rounded-lg text-base focus:outline-none focus:border-primary"
                autoCapitalize="off"
                autoCorrect="off"
              />
              <p className="text-xs text-gray-400 mt-1">填中继服务器地址（不含 /test 路径）；局域网直连填电脑内网 IP:17530。</p>
            </div>

            <div>
              <label className="text-sm text-gray-600 mb-1.5 block">配对码</label>
              <input
                type="text"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="6 位数字"
                inputMode="numeric"
                maxLength={6}
                className="w-full px-3 py-2.5 border border-gray-300 rounded-lg text-base tracking-widest text-center focus:outline-none focus:border-primary"
              />
            </div>

            {error && (
              <p className="text-red-500 text-sm text-center">{error}</p>
            )}

            <button
              onClick={handlePair}
              disabled={loading}
              className="w-full py-2.5 bg-primary text-white rounded-lg text-base font-medium disabled:opacity-50 active:opacity-80"
            >
              {loading ? '配对中...' : '配对连接'}
            </button>
          </>
        )}

        <p className="text-xs text-gray-400 text-center">
          推荐扫码：电脑端 设置 → 远程访问 生成配对二维码<br />
          手机相机扫码即可自动连接；无法扫码时再手动输入
        </p>
      </div>
    </div>
  )
}
