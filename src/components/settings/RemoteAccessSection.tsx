import { useState, useEffect, useCallback } from 'react'
import { Wifi, Smartphone, QrCode, RefreshCw, Link2, Unlink } from 'lucide-react'
import { Button } from '../common/Button'

declare global {
  interface Window {
    api: {
      remote: {
        generatePairCode: () => Promise<{ code: string; expiresAt: number; deviceId: string }>
        getStatus: () => Promise<{
          deviceId: string
          relayServer: string
          remoteEnabled: boolean
          remoteMode: string
          hasToken: boolean
          localHealthy: boolean | null
          localDetail: { deviceId?: string; hasToken?: boolean } | null
          relayPcConnected: number | null
        }>
        revoke: () => Promise<boolean>
      }
    }
  }
}

export function RemoteAccessSection() {
  const [status, setStatus] = useState<{
    deviceId: string
    relayServer: string
    remoteEnabled: boolean
    remoteMode: string
    hasToken: boolean
    localHealthy: boolean | null
    localDetail: { deviceId?: string; hasToken?: boolean } | null
    relayPcConnected: number | null
  } | null>(null)
  const [pairCode, setPairCode] = useState<string | null>(null)
  const [pairExpiry, setPairExpiry] = useState<number | null>(null)
  const [loading, setLoading] = useState(false)
  const [localIp, setLocalIp] = useState('')
  const [relayServer, setRelayServer] = useState('')
  const [savingServer, setSavingServer] = useState(false)

  const refreshStatus = useCallback(async () => {
    try {
      const s = await window.api.remote.getStatus()
      setStatus(s)
      setRelayServer(s.relayServer || '')
    } catch (err) {
      console.error('远程访问状态获取失败:', err)
    }
  }, [])

  useEffect(() => {
    refreshStatus()
  }, [refreshStatus])

  const handleGenerateCode = async () => {
    setLoading(true)
    try {
      const result = await window.api.remote.generatePairCode()
      setPairCode(result.code)
      setPairExpiry(result.expiresAt)
    } catch (err) {
      console.error('生成配对码失败:', err)
    } finally {
      setLoading(false)
    }
  }

  const handleRevoke = async () => {
    if (!confirm('确定解除配对？手机端将无法连接。')) return
    try {
      await window.api.remote.revoke()
      setPairCode(null)
      refreshStatus()
    } catch (err) {
      console.error('解除配对失败:', err)
    }
  }

  const isExpired = pairExpiry ? Date.now() > pairExpiry : false
  const remainingSeconds = pairExpiry ? Math.max(0, Math.floor((pairExpiry - Date.now()) / 1000)) : 0

  return (
    <div className="border border-gray-200 rounded-lg p-4 space-y-4">
      <div className="flex items-center gap-2">
        <Wifi className="w-5 h-5 text-purple-600" />
        <h3 className="text-sm font-medium text-gray-800">远程访问</h3>
        <span className={`text-xs px-2 py-0.5 rounded-full ${status?.hasToken ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-500'}`}>
          {status?.hasToken ? '已配对' : '未配对'}
        </span>
      </div>

      {/* 连接状态 */}
      <div className="bg-gray-50 rounded-lg p-3 space-y-2">
        <div className="flex justify-between text-xs">
          <span className="text-gray-500">设备 ID</span>
          <span className="text-gray-700 font-mono">{status?.deviceId?.slice(0, 12) || '...'}</span>
        </div>
        {/* P0-5：本机 17530 真实探活（手机取数的最后一跳），不再假绿 */}
        <div className="flex justify-between text-xs">
          <span className="text-gray-500">本机服务 (17530)</span>
          <span className={
            status?.localHealthy === true ? 'text-green-600'
              : status?.localHealthy === false ? 'text-red-600'
                : 'text-gray-400'
          }>
            {status?.localHealthy === true ? '✓ 在线，可服务手机'
              : status?.localHealthy === false ? '✗ 未响应（应用可能被挂起）'
                : '探测中...'}
          </span>
        </div>
        {/* P0-5：relay 真实 pcConnected（电脑是否真经服务器连着） */}
        {status?.relayServer ? (
          <div className="flex justify-between text-xs">
            <span className="text-gray-500">中转服务器</span>
            <span className={
              status?.relayPcConnected != null
                ? (status.relayPcConnected >= 1 ? 'text-green-600' : 'text-red-600')
                : 'text-gray-400'
            }>
              {status?.relayPcConnected != null
                ? (status.relayPcConnected >= 1 ? `✓ 电脑已连接 (${status.relayPcConnected})` : '✗ 电脑未连接')
                : '探测中...'}
            </span>
          </div>
        ) : null}
        <div className="flex justify-between text-xs">
          <span className="text-gray-500">配对状态</span>
          <span className={status?.hasToken ? 'text-green-600' : 'text-gray-400'}>
            {status?.hasToken ? '✓ 手机已配对' : '未配对'}
          </span>
        </div>
      </div>

      {/* 服务器地址配置 */}
      <div className="space-y-2">
        <label className="text-xs text-gray-500">中转服务器地址（远程访问用）</label>
        <div className="flex gap-2">
          <input
            type="text"
            value={relayServer}
            onChange={(e) => setRelayServer(e.target.value)}
            placeholder="wss://relay.luolichen.top"
            className="flex-1 px-3 py-1.5 text-sm border border-gray-300 rounded-lg focus:outline-none focus:border-purple-500"
          />
          <button
            onClick={async () => {
              setSavingServer(true)
              try {
                await window.api.settings.update({ relayServer: relayServer.trim() })
                await refreshStatus()
              } finally {
                setSavingServer(false)
              }
            }}
            disabled={savingServer}
            className="px-3 py-1.5 text-sm bg-purple-600 text-white rounded-lg disabled:opacity-50 whitespace-nowrap"
          >
            {savingServer ? '保存中...' : '保存'}
          </button>
        </div>
        <p className="text-[11px] text-gray-400">
          同 Wi-Fi 直连无需配置；外出远程访问需填入服务器地址
        </p>
      </div>

      {/* 配对码区域 */}
      {!status?.hasToken && (
        <div className="space-y-3">
          {pairCode && !isExpired ? (
            <div className="bg-purple-50 border border-purple-200 rounded-lg p-4 text-center">
              <div className="text-xs text-gray-500 mb-2">配对码（{Math.floor(remainingSeconds / 60)}:{String(remainingSeconds % 60).padStart(2, '0')} 后过期）</div>
              <div className="text-3xl font-mono font-bold tracking-[0.3em] text-purple-700 mb-3">{pairCode}</div>
              <div className="text-xs text-gray-500">
                <Smartphone className="w-3 h-3 inline mr-1" />
                手机浏览器访问 <code className="bg-white px-1.5 py-0.5 rounded text-purple-600">http://电脑IP:17530/test</code>
                <br />
                输入上方配对码完成配对
              </div>
              <Button variant="ghost" size="sm" onClick={handleGenerateCode} className="mt-3">
                <RefreshCw className="w-3 h-3 mr-1" /> 重新生成
              </Button>
            </div>
          ) : (
            <Button onClick={handleGenerateCode} disabled={loading} size="sm">
              <QrCode className="w-4 h-4 mr-1" />
              {loading ? '生成中...' : pairCode ? '配对码已过期，重新生成' : '生成配对码'}
            </Button>
          )}
        </div>
      )}

      {/* 解除配对 */}
      {status?.hasToken && (
        <Button variant="ghost" size="sm" onClick={handleRevoke} className="text-red-600">
          <Unlink className="w-3 h-3 mr-1" /> 解除配对
        </Button>
      )}

      {/* 使用说明 */}
      <div className="text-xs text-gray-400 space-y-1">
        <div className="flex items-start gap-1">
          <span className="text-purple-400">1.</span>
          <span>确保手机和电脑在同一 Wi-Fi 网络</span>
        </div>
        <div className="flex items-start gap-1">
          <span className="text-purple-400">2.</span>
          <span>点击「生成配对码」获取 6 位数字</span>
        </div>
        <div className="flex items-start gap-1">
          <span className="text-purple-400">3.</span>
          <span>手机浏览器访问 <code className="bg-gray-100 px-1 rounded">http://电脑IP:17530/test</code></span>
        </div>
        <div className="flex items-start gap-1">
          <span className="text-purple-400">4.</span>
          <span>输入配对码完成连接，即可手机端创作</span>
        </div>
      </div>
    </div>
  )
}
