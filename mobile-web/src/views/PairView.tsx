import { useState } from 'react'
import { pair, setAuth } from '../api/client'

interface Props {
  onPaired: () => void
}

export function PairView({ onPaired }: Props) {
  const [serverUrl, setServerUrl] = useState('')
  const [code, setCode] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const handlePair = async () => {
    if (!serverUrl.trim() || !code.trim()) {
      setError('请填写服务器地址和配对码')
      return
    }

    setLoading(true)
    setError('')

    try {
      const result = await pair(serverUrl.trim(), code.trim())
      // C1：配对时一并持久化电脑内网 IP（lanIp），供在家优先走局域网直连、离家自动切中转
      setAuth(result.token, serverUrl.trim(), result.deviceId, result.lanIp || '')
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
        <div>
          <label className="text-sm text-gray-600 mb-1.5 block">服务器地址</label>
          <input
            type="text"
            value={serverUrl}
            onChange={(e) => setServerUrl(e.target.value)}
            placeholder="如 https://relay.luolichen.top"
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

        <p className="text-xs text-gray-400 text-center">
          请在电脑端作家助手控制台执行<br />
          <code className="bg-gray-100 px-1.5 py-0.5 rounded text-primary">
            window.api.remote.generatePairCode()
          </code>
          <br />
          获取配对码
        </p>
      </div>
    </div>
  )
}
