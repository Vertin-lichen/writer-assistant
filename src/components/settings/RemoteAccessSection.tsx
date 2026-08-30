import { useState, useEffect, useCallback } from 'react'
import { Wifi, QrCode, RefreshCw, Link2, Unlink } from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import { Button } from '../common/Button'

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
  const [pairLanIp, setPairLanIp] = useState('')
  const [pairRelayUrl, setPairRelayUrl] = useState('')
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
      setPairLanIp(result.lanIp || '')
      setPairRelayUrl(result.relayUrl || '')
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

  // 倒计时每秒走动
  const [, forceTick] = useState(0)
  useEffect(() => {
    if (!pairExpiry || isExpired) return
    const t = setInterval(() => forceTick((x) => x + 1), 1000)
    return () => clearInterval(t)
  }, [pairExpiry, isExpired])

  // 扫码即连 URL（配对码走 URL fragment #，不会出现在服务器日志里）
  const lanPairUrl = pairCode && pairLanIp ? `http://${pairLanIp}:17530/test#code=${pairCode}` : ''
  const relayPairUrl = pairCode && pairRelayUrl ? `${pairRelayUrl}/test#code=${pairCode}` : ''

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
            {status?.localHealthy === true ? '✓ 在线（本机自检，局域网可用）'
              : status?.localHealthy === false ? '✗ 未响应（应用可能被挂起）'
                : '探测中...'}
          </span>
        </div>
        {/* P0-5：relay 真实 pcConnected（电脑是否真经服务器连着）——远程扫码配对与远程访问都依赖此连接 */}
        {status?.relayServer ? (
          <>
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
            {status?.relayPcConnected === 0 && (
              <div className="text-[11px] text-red-500 leading-relaxed">
                电脑未连上中转：远程扫码配对/远程访问不可用（局域网不受影响）。请确认中转地址已保存、服务器可达
              </div>
            )}
          </>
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
            placeholder="wss://relay.example.com"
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
              <div className="text-xs text-gray-500 mb-3">手机扫码即连（{Math.floor(remainingSeconds / 60)}:{String(remainingSeconds % 60).padStart(2, '0')} 后过期）</div>
              <div className={`flex justify-center ${lanPairUrl && relayPairUrl ? 'gap-6' : ''}`}>
                {lanPairUrl && (
                  <div>
                    <div className="bg-white p-2.5 rounded-lg border border-purple-100 inline-block">
                      <QRCodeSVG value={lanPairUrl} size={140} level="M" />
                    </div>
                    <div className="text-xs text-gray-500 mt-1.5">同 Wi-Fi 直连</div>
                  </div>
                )}
                {relayPairUrl && (
                  <div>
                    <div className="bg-white p-2.5 rounded-lg border border-purple-100 inline-block">
                      <QRCodeSVG value={relayPairUrl} size={140} level="M" />
                    </div>
                    <div className="text-xs text-gray-500 mt-1.5">远程中转</div>
                  </div>
                )}
              </div>
              {!lanPairUrl && !relayPairUrl && (
                <div className="text-xs text-gray-500 mb-1">未获取到网络地址，请用下方配对码手动连接</div>
              )}
              <div className="text-xs text-gray-500 mt-3">
                或手动连接：手机浏览器访问{' '}
                <code className="bg-white px-1.5 py-0.5 rounded text-purple-600">
                  {lanPairUrl ? `http://${pairLanIp}:17530/test` : 'http://电脑IP:17530/test'}
                </code>
                ，输入配对码
              </div>
              <div className="text-2xl font-mono font-bold tracking-[0.3em] text-purple-700 mt-2">{pairCode}</div>
              <Button variant="ghost" size="sm" onClick={handleGenerateCode} className="mt-2">
                <RefreshCw className="w-3 h-3 mr-1" /> 重新生成
              </Button>
            </div>
          ) : (
            <Button onClick={handleGenerateCode} disabled={loading} size="sm">
              <QrCode className="w-4 h-4 mr-1" />
              {loading ? '生成中...' : pairCode ? '配对码已过期，重新生成' : '生成配对二维码'}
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
          <span>点击「生成配对二维码」</span>
        </div>
        <div className="flex items-start gap-1">
          <span className="text-purple-400">2.</span>
          <span>手机相机扫码（同 Wi-Fi 扫「直连」码；外出远程扫「中转」码）自动完成配对</span>
        </div>
        <div className="flex items-start gap-1">
          <span className="text-purple-400">3.</span>
          <span>无法扫码时，手机浏览器访问 <code className="bg-gray-100 px-1 rounded">http://电脑IP:17530/test</code> 手动输入配对码</span>
        </div>
        <div className="flex items-start gap-1">
          <span className="text-purple-400">4.</span>
          <span>配对后手机与电脑自动保持连接，在家走局域网、在外走中转</span>
        </div>
      </div>
    </div>
  )
}
