import { useState, useEffect } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { ArrowLeft, Save, FileText, Plus, Edit2, Trash2, Check, ChevronDown, ChevronRight, RefreshCw, Wifi, ExternalLink, Download } from 'lucide-react'
import type { AppSettings, ApiProfile, ProfileModel, PromptTemplate, ResponseMode, ResponseFormat, AgentLogSettings } from '@/types'
import { COMMON_MODELS_BY_PROVIDER, DEFAULT_LOG_SETTINGS, PROVIDER_PRESETS, SILICONFLOW_PRESET, inferThinkingProfile, resolveActiveProfile, seedModelsFor } from '@/types'
import { ALL_DEFAULT_PROMPTS } from '@/lib/agent/defaultPrompts'
import { Button } from '../common/Button'
import { Input, Textarea } from '../common/Input'
import { Dialog } from '../common/Dialog'
import { RemoteAccessSection } from './RemoteAccessSection'

const PROVIDER_LABELS: Record<ApiProfile['provider'], string> = {
  deepseek: 'DeepSeek 官方',
  siliconflow: '硅基流动',
  openai: 'OpenAI 兼容',
}

interface Props {
  settings: AppSettings
  onUpdate: (updates: Partial<AppSettings>) => Promise<AppSettings>
  onBack: () => void
  templates: PromptTemplate[]
  onCreateTemplate: (name: string, content: string) => Promise<PromptTemplate>
  onUpdateTemplate: (id: string, updates: Partial<PromptTemplate>) => Promise<PromptTemplate>
  onDeleteTemplate: (id: string) => Promise<boolean>
}

export function SettingsView(props: Props) {
  const [local, setLocal] = useState<AppSettings>(props.settings)
  const [saved, setSaved] = useState(false)
  const [showTemplateDialog, setShowTemplateDialog] = useState(false)
  const [editingTemplate, setEditingTemplate] = useState<PromptTemplate | null>(null)
  const [tplName, setTplName] = useState('')
  const [tplContent, setTplContent] = useState('')
  const [logSettings, setLogSettings] = useState<AgentLogSettings>(DEFAULT_LOG_SETTINGS)

  // ===== 关于 / 更新日志 =====
  const [appVersion, setAppVersion] = useState('')
  const [updateState, setUpdateState] = useState<{
    checking?: boolean
    ok?: boolean
    latest?: string
    body?: string
    url?: string
    error?: string
  }>({})
  const [localChangelog, setLocalChangelog] = useState<string | null>(null)

  useEffect(() => {
    setLocal(props.settings)
  }, [props.settings])

  // 加载日志设置
  useEffect(() => {
    window.api.agentLogs.getSettings().then(setLogSettings).catch(() => {})
  }, [])

  // 版本号（v2.4.3 新增：便于判断客户端是否为最新）
  useEffect(() => {
    window.api.app.getVersion().then(setAppVersion).catch(() => {})
  }, [])

  /** 简单 semver 比较：a > b 返回 true */
  const isNewerVersion = (a: string, b: string): boolean => {
    const pa = a.split('.').map((x) => parseInt(x) || 0)
    const pb = b.split('.').map((x) => parseInt(x) || 0)
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
      const x = pa[i] || 0
      const y = pb[i] || 0
      if (x !== y) return x > y
    }
    return false
  }

  const checkUpdates = async (silent = false) => {
    if (!silent) setUpdateState((s) => ({ ...s, checking: true }))
    const res = await window.api.updates.check()
    if (silent && !res.ok) return // 静默失败不打扰
    setUpdateState({
      checking: false,
      ok: res.ok,
      latest: res.latest,
      body: res.body,
      url: res.url,
      error: res.error,
    })
  }

  // 启动时静默检查一次更新（失败无感）
  useEffect(() => {
    checkUpdates(true)
  }, [])

  // ===== API 方案（Profile）=====
  const [showProfileDialog, setShowProfileDialog] = useState(false)
  const [editingProfile, setEditingProfile] = useState<ApiProfile | null>(null)
  const [profileForm, setProfileForm] = useState({
    name: '',
    provider: 'deepseek' as ApiProfile['provider'],
    baseUrl: '',
    apiKey: '',
    echoReasoning: undefined as boolean | undefined,
    failoverEnabled: true,
    presetKey: '' as string,
  })
  const [showModelDialog, setShowModelDialog] = useState(false)
  const [modelDialogProfile, setModelDialogProfile] = useState<ApiProfile | null>(null)
  const [modelDraft, setModelDraft] = useState<ProfileModel[]>([])

  // 当前生效方案与模型（随编辑实时联动）
  const { model: curModel } = resolveActiveProfile(local)
  const thinkingCapable = curModel?.supportsThinking !== false
  // 当前模型可用的思考档位（effortOptions 缺省按协议推断）
  const curEffortOptions = curModel?.effortOptions ?? (curModel?.thinkingProfile === 'deepseek' || curModel?.thinkingProfile === 'sf_bool' ? ['high', 'max'] : [])

  // 思考协议 → 档位映射（「管理模型」中改协议时自动联动）
  const THINKING_EFFORT_BY_PROFILE: Record<string, string[]> = {
    deepseek: ['high', 'max'],
    sf_bool: ['high', 'max'],
    sf_bool_no_effort: [],
    none: [],
  }

  const addPresetProfile = (preset: Omit<ApiProfile, 'id' | 'apiKey' | 'activeModelId'>) => {
    const profiles = [...(local.apiProfiles || [])]
    const id = 'profile_' + Date.now().toString(36)
    profiles.push({
      id,
      name: preset.name,
      provider: preset.provider,
      baseUrl: preset.baseUrl,
      apiKey: local.apiKey || '',
      models: preset.models.map((m) => ({ ...m })),
      activeModelId: preset.models[0]?.id || '',
      failoverEnabled: true,
    })
    // 第一个方案自动设为使用中
    setLocal({ ...local, apiProfiles: profiles, activeProfileId: profiles.length === 1 ? id : local.activeProfileId })
  }

  const setActiveProfile = (id: string) => setLocal({ ...local, activeProfileId: id })

  const openCreateProfile = () => {
    setEditingProfile(null)
    setProfileForm({ name: '', provider: 'deepseek', baseUrl: '', apiKey: '', echoReasoning: undefined, failoverEnabled: true, presetKey: '' })
    setShowProfileDialog(true)
  }

  const openEditProfile = (p: ApiProfile) => {
    setEditingProfile(p)
    setProfileForm({
      name: p.name,
      provider: p.provider,
      baseUrl: p.baseUrl,
      apiKey: p.apiKey,
      echoReasoning: p.echoReasoningContent,
      failoverEnabled: p.failoverEnabled !== false,
      presetKey: '',
    })
    setShowProfileDialog(true)
  }

  /** 选择供应商模板：自动预填名称/端点/协议/模型 */
  const applyPreset = (key: string) => {
    const preset = PROVIDER_PRESETS.find((p) => p.key === key)
    if (!preset) return
    setProfileForm((prev) => ({
      ...prev,
      presetKey: key,
      name: preset.name,
      provider: preset.provider,
      baseUrl: preset.baseUrl,
    }))
  }

  const saveProfile = () => {
    if (!profileForm.name.trim() || !profileForm.baseUrl.trim()) return
    const profiles = [...(local.apiProfiles || [])]
    if (editingProfile) {
      const idx = profiles.findIndex((x) => x.id === editingProfile.id)
      if (idx >= 0) {
        profiles[idx] = {
          ...profiles[idx],
          name: profileForm.name.trim(),
          provider: profileForm.provider,
          baseUrl: profileForm.baseUrl.trim(),
          apiKey: profileForm.apiKey,
          echoReasoningContent: profileForm.echoReasoning,
          failoverEnabled: profileForm.failoverEnabled,
        }
      }
    } else {
      // 新方案按供应商模板预填模型（无模板则空列表，引导用户「从供应商拉取模型列表」）
      const seed = seedModelsFor(profileForm.provider, profileForm.presetKey || undefined)
      profiles.push({
        id: 'profile_' + Date.now().toString(36),
        name: profileForm.name.trim(),
        provider: profileForm.provider,
        baseUrl: profileForm.baseUrl.trim(),
        apiKey: profileForm.apiKey,
        models: seed.map((m) => ({ ...m })),
        activeModelId: seed[0]?.id || '',
        failoverEnabled: profileForm.failoverEnabled,
      })
    }
    setLocal({ ...local, apiProfiles: profiles })
    setShowProfileDialog(false)
  }

  const deleteProfile = (id: string) => {
    const profiles = (local.apiProfiles || []).filter((x) => x.id !== id)
    setLocal({
      ...local,
      apiProfiles: profiles,
      activeProfileId: local.activeProfileId === id ? (profiles[0]?.id || '') : local.activeProfileId,
    })
  }

  // 输入过程中仅更新 activeModelId（不落库，避免每个字符产生脏模型行）
  const updateProfileModel = (pid: string, modelId: string) => {
    setLocal({ ...local, apiProfiles: (local.apiProfiles || []).map((x) => x.id === pid ? { ...x, activeModelId: modelId } : x) })
  }

  // 提交（失焦/回车）：若输入的模型 ID 不在方案模型列表，自动登记为自定义模型并激活
  const commitProfileModel = (pid: string, modelId: string) => {
    const id = (modelId || '').trim()
    if (!id) return
    setLocal({
      ...local,
      apiProfiles: (local.apiProfiles || []).map((x) => {
        if (x.id !== pid) return x
        if (x.models.some((m) => m.id === id)) return { ...x, activeModelId: id }
        const inferred = inferThinkingProfile(x.provider, id)
        return {
          ...x,
          models: [...x.models, { id, label: id, maxOutput: 16_384, maxContext: 128_000, supportsThinking: true, ...inferred }],
          activeModelId: id,
        }
      }),
    })
  }

  const openModelDialog = (p: ApiProfile) => {
    setModelDialogProfile(p)
    setModelDraft(p.models.map((m) => ({ ...m })))
    setShowModelDialog(true)
  }

  const updateModelDraft = (idx: number, patch: Partial<ProfileModel>) => {
    setModelDraft((prev) => prev.map((m, i) => {
      if (i !== idx) return m
      const next = { ...m, ...patch }
      // 切换思考协议时自动联动档位列表与思考开关
      if (patch.thinkingProfile) {
        next.effortOptions = THINKING_EFFORT_BY_PROFILE[patch.thinkingProfile] ?? []
        next.supportsThinking = patch.thinkingProfile !== 'none'
      }
      return next
    }))
  }
  const addModelRow = () => setModelDraft((prev) => [...prev, { id: '', label: '', maxOutput: 16_384, maxContext: 128_000, supportsThinking: true }])
  const removeModelRow = (idx: number) => setModelDraft((prev) => prev.filter((_, i) => i !== idx))

  const saveModelDialog = () => {
    const pid = modelDialogProfile?.id
    if (!pid) return
    setLocal({
      ...local,
      apiProfiles: (local.apiProfiles || []).map((x) => x.id === pid
        ? { ...x, models: modelDraft, activeModelId: modelDraft.some((m) => m.id === x.activeModelId) ? x.activeModelId : (modelDraft[0]?.id || '') }
        : x),
    })
    setShowModelDialog(false)
  }

  // 从供应商拉取模型列表 / 测试连接
  const [fetchState, setFetchState] = useState<{ busy: boolean; msg: string; ok?: boolean } | null>(null)
  const [testState, setTestState] = useState<{ busy: boolean; msg: string; ok?: boolean } | null>(null)

  const handleFetchModels = async () => {
    const pid = modelDialogProfile?.id
    if (!pid) return
    setFetchState({ busy: true, msg: '正在从供应商拉取模型列表...' })
    const res = await window.api.profiles.fetchModels(pid)
    if (res.ok && res.models) {
      const existing = new Set(modelDraft.map((m) => m.id))
      const added: ProfileModel[] = []
      for (const id of res.models) {
        if (!existing.has(id)) {
          const inferred = inferThinkingProfile(modelDialogProfile?.provider ?? 'openai', id)
          added.push({ id, label: id, maxOutput: 16_384, maxContext: 128_000, supportsThinking: true, ...inferred })
        }
      }
      if (added.length > 0) setModelDraft((prev) => [...prev, ...added])
      setFetchState({ busy: false, ok: true, msg: `已拉取 ${res.models.length} 个模型（新增 ${added.length} 个），点击保存生效` })
    } else {
      setFetchState({ busy: false, ok: false, msg: res.error || '拉取失败' })
    }
  }

  const handleTestConnection = async () => {
    const pid = modelDialogProfile?.id
    if (!pid) return
    setTestState({ busy: true, msg: '测试中...' })
    const res = await window.api.profiles.testConnection(pid)
    if (res.ok) {
      setTestState({ busy: false, ok: true, msg: `连接成功（HTTP ${res.status}）` })
    } else {
      setTestState({ busy: false, ok: false, msg: res.error || '连接失败' })
    }
  }

  const updateLogSettings = async (updates: Partial<AgentLogSettings>) => {
    const next = { ...logSettings, ...updates }
    setLogSettings(next)
    try {
      await window.api.agentLogs.updateSettings(updates)
    } catch (e) {
      console.error('更新日志设置失败:', e)
    }
  }

  const handleSave = async () => {
    await props.onUpdate(local)
    setSaved(true)
    setTimeout(() => setSaved(false), 2000)
  }

  const applyTemplate = (tpl: PromptTemplate) => {
    setLocal({ ...local, systemPrompt: tpl.content, selectedPromptTemplateId: tpl.id })
  }

  const openCreateTemplate = () => {
    setEditingTemplate(null)
    setTplName('')
    setTplContent(local.systemPrompt)
    setShowTemplateDialog(true)
  }

  const openEditTemplate = (tpl: PromptTemplate) => {
    setEditingTemplate(tpl)
    setTplName(tpl.name)
    setTplContent(tpl.content)
    setShowTemplateDialog(true)
  }

  const saveTemplate = async () => {
    if (!tplName.trim() || !tplContent.trim()) return
    if (editingTemplate) {
      await props.onUpdateTemplate(editingTemplate.id, { name: tplName.trim(), content: tplContent.trim() })
    } else {
      const tpl = await props.onCreateTemplate(tplName.trim(), tplContent.trim())
      setLocal({ ...local, selectedPromptTemplateId: tpl.id })
    }
    setShowTemplateDialog(false)
  }

  const deleteTemplate = async (id: string) => {
    await props.onDeleteTemplate(id)
    if (local.selectedPromptTemplateId === id) {
      setLocal({ ...local, selectedPromptTemplateId: null })
    }
  }

  return (
    <div className="flex h-full flex-col">
      {/* 顶部栏 */}
      <div className="flex items-center justify-between border-b border-border px-4 py-3">
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="icon" onClick={props.onBack}>
            <ArrowLeft size={18} />
          </Button>
          <h1 className="text-base font-semibold">设置</h1>
        </div>
        <Button variant="primary" size="sm" onClick={handleSave}>
          {saved ? (
            <>
              <Check size={14} className="mr-1" /> 已保存
            </>
          ) : (
            <>
              <Save size={14} className="mr-1" /> 保存
            </>
          )}
        </Button>
      </div>

      {/* 设置内容 */}
      <div className="flex-1 overflow-y-auto p-6">
        <div className="mx-auto max-w-2xl space-y-6">
          {/* API 方案 */}
          <section>
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-foreground">API 方案</h2>
              <div className="flex items-center gap-2">
                <Button variant="outline" size="sm" onClick={() => addPresetProfile(SILICONFLOW_PRESET)}>
                  <Plus size={14} className="mr-1" /> 添加硅基流动方案
                </Button>
                <Button variant="outline" size="sm" onClick={openCreateProfile}>新建方案</Button>
              </div>
            </div>

            {/* 方案卡片列表 */}
            <div className="space-y-2">
              {(local.apiProfiles || []).map((p) => (
                <div key={p.id} className={`rounded-md border p-3 ${p.id === local.activeProfileId ? 'border-primary bg-primary/5' : 'border-border'}`}>
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-medium">{p.name}</span>
                      <span className="rounded bg-secondary px-1.5 py-0.5 text-[10px] text-muted-foreground">
                        {PROVIDER_LABELS[p.provider]}
                      </span>
                      {p.id === local.activeProfileId && (
                        <span className="rounded bg-primary/10 px-1.5 py-0.5 text-[10px] text-primary">使用中</span>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      {p.id !== local.activeProfileId && (
                        <Button variant="outline" size="sm" onClick={() => setActiveProfile(p.id)}>切换</Button>
                      )}
                      <Button variant="ghost" size="sm" onClick={() => openEditProfile(p)}><Edit2 size={13} /></Button>
                      {(local.apiProfiles || []).length > 1 && (
                        <Button variant="ghost" size="sm" onClick={() => deleteProfile(p.id)}><Trash2 size={13} className="text-destructive" /></Button>
                      )}
                    </div>
                  </div>

                  {/* 方案内模型选择：可编辑输入，支持任意模型 ID（如硅基流动其他模型） */}
                  <div className="mt-2 flex items-center gap-2">
                    <div className="relative flex-1">
                      <input
                        list={`models-${p.id}`}
                        className="w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm"
                        value={p.activeModelId}
                        onChange={(e) => updateProfileModel(p.id, e.target.value)}
                        onBlur={(e) => commitProfileModel(p.id, e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') commitProfileModel(p.id, (e.target as HTMLInputElement).value)
                        }}
                        placeholder="选择或直接输入模型 ID，如 Qwen/Qwen3.6-35B-A3B"
                      />
                      <datalist id={`models-${p.id}`}>
                        {p.models.map((m) => (
                          <option key={m.id} value={m.id}>{m.label} · {(m.maxContext / 1000).toFixed(0)}K 上下文</option>
                        ))}
                        {(COMMON_MODELS_BY_PROVIDER[p.provider] || [])
                          .filter((id) => !p.models.some((m) => m.id === id))
                          .map((id) => (
                            <option key={id} value={id} />
                          ))}
                      </datalist>
                    </div>
                    <Button variant="ghost" size="sm" onClick={() => openModelDialog(p)}>管理模型</Button>
                  </div>
                  <p className="mt-1 text-[10px] text-muted-foreground">
                    可直接输入任意模型 ID，回车/失焦后自动登记并生效；上限与上下文可在「管理模型」中调整
                  </p>
                </div>
              ))}
            </div>

            {/* 自动切换开关 */}
            <label className="mt-3 flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={!!local.autoFailover}
                onChange={(e) => setLocal({ ...local, autoFailover: e.target.checked })}
              />
              请求失败时自动切换到下一可用方案（401/429/5xx/网络错误时触发）
            </label>
          </section>

          {/* 响应模式 */}
          <section>
            <h2 className="mb-3 text-sm font-semibold text-foreground">响应模式</h2>
            <div className="grid grid-cols-3 gap-2">
              {([
                { mode: 'fast' as ResponseMode, name: '快速模式', desc: '不开启思考，快速响应' },
                { mode: 'think' as ResponseMode, name: '思考', desc: '开启思考过程' },
                { mode: 'deep_think' as ResponseMode, name: '深度思考', desc: '思考 + 最高强度档位' },
              ]).map(({ mode, name, desc }) => (
                <button
                  key={mode}
                  onClick={() => {
                    const updates: Partial<AppSettings> = { responseMode: mode }
                    // 切换模式时自动设置默认 effort
                    if (mode === 'think') updates.reasoningEffort = 'high'
                    else if (mode === 'deep_think') updates.reasoningEffort = 'max'
                    setLocal({ ...local, ...updates })
                  }}
                  disabled={mode !== 'fast' && !thinkingCapable}
                  className={`rounded-md border p-3 text-left transition-colors ${
                    local.responseMode === mode
                      ? 'border-primary bg-primary/5'
                      : 'border-border hover:bg-accent'
                  } ${mode !== 'fast' && !thinkingCapable ? 'cursor-not-allowed opacity-40' : ''}`}
                >
                  <div className="text-sm font-medium">{name}</div>
                  <div className="text-xs text-muted-foreground">{desc}</div>
                </button>
              ))}
            </div>
            {!thinkingCapable && (
              <p className="mt-2 text-xs text-amber-600">当前模型不支持思考模式，思考/深度思考已禁用</p>
            )}
            {/* 思考强度选择（仅在思考/深度思考模式下显示；档位按当前模型自动对齐） */}
            {local.responseMode !== 'fast' && (
              <div className="mt-3">
                {curEffortOptions.length > 1 ? (
                  <>
                    <label className="mb-1 block text-xs text-muted-foreground">思考强度 (reasoning_effort)</label>
                    <div className="flex gap-2">
                      {curEffortOptions.map((effort) => (
                        <button
                          key={effort}
                          onClick={() => setLocal({ ...local, reasoningEffort: effort as 'high' | 'max' })}
                          className={`flex-1 rounded-md border px-3 py-2 text-sm transition-colors ${
                            (local.reasoningEffort || 'high') === effort
                              ? 'border-primary bg-primary/5'
                              : 'border-border hover:bg-accent'
                          }`}
                        >
                          {effort}
                        </button>
                      ))}
                    </div>
                  </>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    当前模型无思考强度档位（思考开/关由响应模式控制）
                  </p>
                )}
              </div>
            )}
          </section>

          {/* 参数 */}
          <section>
            <h2 className="mb-3 text-sm font-semibold text-foreground">生成参数</h2>
            <div className="space-y-3">
              <div>
                <label className="mb-1 flex items-center justify-between text-xs text-muted-foreground">
                  <span>温度 (Temperature)</span>
                  <span className="font-mono">{local.temperature.toFixed(1)}</span>
                </label>
                <input
                  type="range"
                  min="0"
                  max="2"
                  step="0.1"
                  value={local.temperature}
                  onChange={(e) => setLocal({ ...local, temperature: parseFloat(e.target.value) })}
                  className="w-full"
                  disabled={local.responseMode !== 'fast'}
                />
                {local.responseMode !== 'fast' && (
                  <p className="mt-0.5 text-[11px] text-muted-foreground/70">思考模式下温度不生效</p>
                )}
              </div>
              <div>
                <label className="mb-1 block text-xs text-muted-foreground">
                  最大 Tokens{curModel ? `（${curModel.label} 上限 ${(curModel.maxOutput / 1000).toFixed(0)}K）` : ''}
                </label>
                <Input
                  type="number"
                  min="256"
                  max={curModel?.maxOutput ?? 384_000}
                  step="256"
                  value={local.maxTokens}
                  onChange={(e) => setLocal({ ...local, maxTokens: parseInt(e.target.value) || 4096 })}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-muted-foreground">响应格式</label>
                <div className="flex gap-2">
                  {(['text', 'json_object'] as ResponseFormat[]).map((fmt) => (
                    <button
                      key={fmt}
                      onClick={() => setLocal({ ...local, responseFormat: fmt })}
                      className={`flex-1 rounded-md border px-3 py-2 text-sm transition-colors ${
                        local.responseFormat === fmt
                          ? 'border-primary bg-primary/5'
                          : 'border-border hover:bg-accent'
                      }`}
                    >
                      {fmt === 'text' ? '文本' : 'JSON 对象'}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </section>

          {/* 系统提示词 */}
          <section>
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-foreground">系统提示词</h2>
              <Button variant="outline" size="sm" onClick={openCreateTemplate}>
                <Plus size={14} className="mr-1" /> 存为模板
              </Button>
            </div>
            <Textarea
              value={local.systemPrompt}
              onChange={(e) => setLocal({ ...local, systemPrompt: e.target.value })}
              rows={6}
              placeholder="输入系统提示词..."
            />

            {/* 模板列表 */}
            {props.templates.length > 0 && (
              <div className="mt-3 space-y-1.5">
                <div className="text-xs text-muted-foreground">提示词模板</div>
                {props.templates.map((tpl) => (
                  <div
                    key={tpl.id}
                    className={`group flex items-center gap-2 rounded-md border p-2.5 transition-colors ${
                      local.selectedPromptTemplateId === tpl.id
                        ? 'border-primary bg-primary/5'
                        : 'border-border'
                    }`}
                  >
                    <FileText size={14} className="shrink-0 opacity-60" />
                    <button
                      onClick={() => applyTemplate(tpl)}
                      className="flex-1 text-left text-sm hover:underline"
                    >
                      {tpl.name}
                    </button>
                    <button
                      onClick={() => openEditTemplate(tpl)}
                      className="opacity-0 group-hover:opacity-60 hover:opacity-100"
                    >
                      <Edit2 size={13} />
                    </button>
                    <button
                      onClick={() => deleteTemplate(tpl.id)}
                      className="opacity-0 group-hover:opacity-60 hover:opacity-100"
                    >
                      <Trash2 size={13} className="text-destructive" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Agent 提示词配置 */}
          <section>
            <details className="group">
              <summary className="cursor-pointer text-sm font-semibold text-foreground">
                Agent 提示词配置（高级，共 8 项）
              </summary>
              <div className="mt-3 space-y-4">
                <PromptEditor
                  label="1. 章节摘要 & 卡片变更提取（updaterPrompt）"
                  value={local.updaterPrompt || ''}
                  defaultValue={ALL_DEFAULT_PROMPTS.updaterPrompt}
                  onChange={(v) => setLocal({ ...local, updaterPrompt: v })}
                  rows={8}
                />
                <PromptEditor
                  label="2. 导入回填单章摘要（backfillSummaryPrompt）"
                  value={local.backfillSummaryPrompt || ''}
                  defaultValue={ALL_DEFAULT_PROMPTS.backfillSummaryPrompt}
                  onChange={(v) => setLocal({ ...local, backfillSummaryPrompt: v })}
                  rows={3}
                />
                <PromptEditor
                  label="3. 旧版卷总结（arcSummaryPrompt，含 from/to 占位符需代码渲染）"
                  value={local.arcSummaryPrompt || ''}
                  defaultValue={ALL_DEFAULT_PROMPTS.arcSummaryPrompt}
                  onChange={(v) => setLocal({ ...local, arcSummaryPrompt: v })}
                  rows={3}
                />
                <PromptEditor
                  label="4. 回填层级提示词（backfillHierarchicalPrompt，5章卷+逐章摘要+卡片）"
                  hint="占位符：{{batchCount}} {{batchStart}} {{batchEnd}} {{prevMinorText}} {{prevMajorText}} {{cardsBrief}}"
                  value={local.backfillHierarchicalPrompt || ''}
                  defaultValue={ALL_DEFAULT_PROMPTS.backfillHierarchicalPrompt}
                  onChange={(v) => setLocal({ ...local, backfillHierarchicalPrompt: v })}
                  rows={10}
                />
                <PromptEditor
                  label="5. 回填大卷提示词（backfillMajorArcPrompt，10章卷）"
                  hint="占位符：{{decadeCount}} {{minorArcsText}} {{summariesText}}"
                  value={local.backfillMajorArcPrompt || ''}
                  defaultValue={ALL_DEFAULT_PROMPTS.backfillMajorArcPrompt}
                  onChange={(v) => setLocal({ ...local, backfillMajorArcPrompt: v })}
                  rows={8}
                />
                <PromptEditor
                  label="6. 创作区系统提示词头部（writingSystemPromptBase）"
                  hint="占位符：{{novelTitle}} {{workspaceName}}"
                  value={local.writingSystemPromptBase || ''}
                  defaultValue={ALL_DEFAULT_PROMPTS.writingSystemPromptBase}
                  onChange={(v) => setLocal({ ...local, writingSystemPromptBase: v })}
                  rows={3}
                />
                <PromptEditor
                  label="7. 创作区模式引导（writingModeGuide）"
                  hint="占位符：{{modeLabel}}（写作/指令模式共用）"
                  value={local.writingModeGuide || ''}
                  defaultValue={ALL_DEFAULT_PROMPTS.writingModeGuide}
                  onChange={(v) => setLocal({ ...local, writingModeGuide: v })}
                  rows={5}
                />
                <PromptEditor
                  label="8. 诊断模式系统提示词（diagnosticSystemPrompt）"
                  value={local.diagnosticSystemPrompt || ''}
                  defaultValue={ALL_DEFAULT_PROMPTS.diagnosticSystemPrompt}
                  onChange={(v) => setLocal({ ...local, diagnosticSystemPrompt: v })}
                  rows={10}
                />
              </div>
            </details>
          </section>

          {/* 日志设置 */}
          <section>
            <details className="group">
              <summary className="cursor-pointer text-sm font-semibold text-foreground">
                日志设置（高级）
              </summary>
              <div className="mt-3 space-y-3">
                <label className="flex items-center gap-2 text-xs">
                  <input
                    type="checkbox"
                    checked={logSettings.enabled}
                    onChange={(e) => updateLogSettings({ enabled: e.target.checked })}
                  />
                  启用日志记录
                </label>

                <div className="space-y-1 pl-5">
                  <label className="flex items-center gap-2 text-xs text-muted-foreground">
                    <input
                      type="checkbox"
                      checked={logSettings.logAgentCall}
                      disabled={!logSettings.enabled}
                      onChange={(e) => updateLogSettings({ logAgentCall: e.target.checked })}
                    />
                    记录 API 调用
                  </label>
                  <label className="flex items-center gap-2 text-xs text-muted-foreground">
                    <input
                      type="checkbox"
                      checked={logSettings.logToolCall}
                      disabled={!logSettings.enabled}
                      onChange={(e) => updateLogSettings({ logToolCall: e.target.checked })}
                    />
                    记录工具调用
                  </label>
                  <label className="flex items-center gap-2 text-xs text-muted-foreground">
                    <input
                      type="checkbox"
                      checked={logSettings.logCardChange}
                      disabled={!logSettings.enabled}
                      onChange={(e) => updateLogSettings({ logCardChange: e.target.checked })}
                    />
                    记录卡片变更
                  </label>
                  <label className="flex items-center gap-2 text-xs text-muted-foreground">
                    <input
                      type="checkbox"
                      checked={logSettings.logChapterChange}
                      disabled={!logSettings.enabled}
                      onChange={(e) => updateLogSettings({ logChapterChange: e.target.checked })}
                    />
                    记录章节变更
                  </label>
                </div>

                <label className="flex items-center gap-2 text-xs text-muted-foreground">
                  <input
                    type="checkbox"
                    checked={logSettings.verbose}
                    disabled={!logSettings.enabled}
                    onChange={(e) => updateLogSettings({ verbose: e.target.checked })}
                  />
                  详细模式（存储完整 prompt/response，占用更多空间）
                </label>

                <div>
                  <label className="mb-1 block text-xs text-muted-foreground">日志保留天数</label>
                  <Input
                    type="number"
                    min="1"
                    max="365"
                    value={String(logSettings.retainDays)}
                    onChange={(e) =>
                      updateLogSettings({ retainDays: parseInt(e.target.value) || 30 })
                    }
                    className="w-24"
                  />
                </div>

                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => window.api.agentLogs.cleanup()}
                  >
                    立即清理过期日志
                  </Button>
                </div>
              </div>
            </details>
          </section>

          {/* 联网检索 */}
          <section>
            <h2 className="mb-3 text-sm font-semibold text-foreground">联网检索</h2>
            <div className="space-y-3 rounded-md border border-border p-3">
              <label className="flex items-center justify-between">
                <div>
                  <div className="text-sm font-medium">启用联网检索</div>
                  <div className="text-xs text-muted-foreground">开启后，对话区与创作区输入栏会出现联网开关按钮</div>
                </div>
                <input
                  type="checkbox"
                  checked={!!local.searchEnabled}
                  onChange={(e) => setLocal({ ...local, searchEnabled: e.target.checked })}
                />
              </label>

              <div>
                <label className="mb-1 block text-xs font-medium text-muted-foreground">
                  百度千帆 AI 搜索 API Key
                </label>
                <div className="flex gap-2">
                  <Input
                    type="password"
                    value={local.baiduSearchApiKey || ''}
                    onChange={(e) => setLocal({ ...local, baiduSearchApiKey: e.target.value })}
                    placeholder="在百度智能云千帆平台获取，独立于对话 API Key"
                    className="flex-1"
                  />
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={async () => {
                      try {
                        const r = await window.api.searchTools.test(local.baiduSearchApiKey || '')
                        if (r.ok) {
                          alert(`连接成功，返回 ${r.count ?? 0} 条结果`)
                        } else {
                          alert('连接失败：' + (r.error || '未知错误'))
                        }
                      } catch (err) {
                        alert('测试异常：' + (err instanceof Error ? err.message : String(err)))
                      }
                    }}
                    disabled={!local.baiduSearchApiKey}
                  >
                    测试连接
                  </Button>
                </div>
                <div className="mt-1 text-[11px] text-muted-foreground">
                  获取：百度智能云 → 千帆大模型平台 → AI 搜索 → 应用密钥。每月免费 1500 次，建议开通后付费避免中断。
                </div>
              </div>

              <details className="group">
                <summary className="cursor-pointer text-xs font-medium text-foreground">
                  高级参数
                </summary>
                <div className="mt-2 space-y-2">
                  <label className="flex items-center justify-between text-xs">
                    <span>搜索结果条数（searchTopK）</span>
                    <Input
                      type="number"
                      value={local.searchTopK ?? 8}
                      onChange={(e) => setLocal({ ...local, searchTopK: Number(e.target.value) || 8 })}
                      className="w-20"
                    />
                  </label>
                  <label className="flex items-center justify-between text-xs">
                    <span>单轮最大搜索次数（searchBudget）</span>
                    <Input
                      type="number"
                      value={local.searchBudget ?? 3}
                      onChange={(e) => setLocal({ ...local, searchBudget: Number(e.target.value) || 3 })}
                      className="w-20"
                    />
                  </label>
                  <label className="flex items-center justify-between text-xs">
                    <span>单轮最大抓取次数（fetchBudget）</span>
                    <Input
                      type="number"
                      value={local.fetchBudget ?? 3}
                      onChange={(e) => setLocal({ ...local, fetchBudget: Number(e.target.value) || 3 })}
                      className="w-20"
                    />
                  </label>
                  <label className="flex items-center justify-between text-xs">
                    <span>单条结果摘要最大字符数</span>
                    <Input
                      type="number"
                      value={local.searchSnippetMaxChars ?? 400}
                      onChange={(e) => setLocal({ ...local, searchSnippetMaxChars: Number(e.target.value) || 400 })}
                      className="w-20"
                    />
                  </label>
                  <label className="flex items-center justify-between text-xs">
                    <span>单次抓取正文最大字符数</span>
                    <Input
                      type="number"
                      value={local.fetchMaxChars ?? 6000}
                      onChange={(e) => setLocal({ ...local, fetchMaxChars: Number(e.target.value) || 6000 })}
                      className="w-20"
                    />
                  </label>
                  <label className="flex items-center justify-between text-xs">
                    <span>时效过滤</span>
                    <select
                      value={local.searchRecencyFilter || ''}
                      onChange={(e) => setLocal({ ...local, searchRecencyFilter: e.target.value })}
                      className="h-8 rounded-md border border-input bg-background px-2 text-xs"
                    >
                      <option value="">不限</option>
                      <option value="week">一周内</option>
                      <option value="month">一月内</option>
                      <option value="semiyear">半年内</option>
                      <option value="year">一年内</option>
                    </select>
                  </label>
                  <label className="flex items-center justify-between text-xs">
                    <div>
                      <span>启用规划器（实验性）</span>
                      <div className="text-[10px] text-muted-foreground">开启后多角度分解+预搜，更耗 token，默认关闭</div>
                    </div>
                    <input
                      type="checkbox"
                      checked={!!local.searchPlannerEnabled}
                      onChange={(e) => setLocal({ ...local, searchPlannerEnabled: e.target.checked })}
                    />
                  </label>
                </div>
              </details>
            </div>
          </section>

          {/* 灵感笔记自由访问 */}
          <section>
            <h2 className="mb-3 text-sm font-semibold text-foreground">灵感笔记</h2>
            <div className="space-y-3 rounded-md border border-border p-3">
              <label className="flex items-center justify-between">
                <div>
                  <div className="text-sm font-medium">灵感自由访问</div>
                  <div className="text-xs text-muted-foreground">
                    开启后，创作 AI 自动读取本作全部灵感注入上下文（无需手动勾选），且创作模式下允许 AI 修改/新增/删除灵感笔记
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={!!local.inspirationFreeAccess}
                  onChange={(e) => setLocal({ ...local, inspirationFreeAccess: e.target.checked })}
                />
              </label>
              <p className="text-[11px] text-muted-foreground/70">
                关闭时保持默认行为：灵感仅在手动勾选或聊天命中关键词（灵感/伏笔/剧情走向等）时注入，创作模式只读
              </p>
            </div>
          </section>

          {/* 远程访问 */}
          <section>
            <h2 className="mb-3 text-sm font-semibold text-foreground">远程访问</h2>
            <RemoteAccessSection />
          </section>

          {/* 关于 / 更新日志 */}
          <section>
            <h2 className="mb-3 text-sm font-semibold text-foreground">关于</h2>
            <div className="space-y-3 rounded-md border border-border p-3">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-sm font-medium">作家助手{appVersion ? ` v${appVersion}` : ''}</div>
                  <div className="text-xs text-muted-foreground">Writer's Assistant · AI 对话与小说创作 · 开源软件</div>
                </div>
                <div className="flex items-center gap-2">
                  {updateState.ok && updateState.latest && appVersion && isNewerVersion(updateState.latest, appVersion) && (
                    <span className="flex items-center gap-1 rounded bg-primary/10 px-1.5 py-0.5 text-[10px] text-primary">
                      <Download size={10} /> 有新版本 v{updateState.latest}
                    </span>
                  )}
                  <Button variant="outline" size="sm" onClick={() => checkUpdates()} disabled={updateState.checking}>
                    <RefreshCw size={13} className={`mr-1 ${updateState.checking ? 'animate-spin' : ''}`} />
                    {updateState.checking ? '检查中...' : '检查更新'}
                  </Button>
                  {updateState.url && (
                    <Button variant="outline" size="sm" onClick={() => window.api.app.openExternal(updateState.url!)}>
                      <ExternalLink size={13} className="mr-1" /> 前往 Releases
                    </Button>
                  )}
                </div>
              </div>
              {updateState.error && !updateState.ok && (
                <p className="text-xs text-muted-foreground">
                  检查更新失败：{updateState.error}
                </p>
              )}
              {updateState.ok && updateState.latest && (
                <p className="text-xs text-muted-foreground">
                  最新版本：v{updateState.latest}
                  {updateState.latest && appVersion && !isNewerVersion(updateState.latest, appVersion) && '（当前已是最新）'}
                </p>
              )}
              {updateState.body && (
                <details className="group">
                  <summary className="cursor-pointer text-xs font-medium text-foreground">
                    更新日志 v{updateState.latest}（在线）
                  </summary>
                  <div className="markdown-body mt-2 rounded bg-secondary/30 p-3 text-xs">
                    <ReactMarkdown remarkPlugins={[remarkGfm]}>{updateState.body}</ReactMarkdown>
                  </div>
                </details>
              )}
              {/* 本地兜底：联网失败或无在线日志时展示本地 CHANGELOG */}
              <details className="group">
                <summary
                  className="cursor-pointer text-xs font-medium text-foreground"
                  onClick={() => {
                    if (localChangelog === null) {
                      window.api.app.getLocalChangelog().then((r) => setLocalChangelog(r.ok ? (r.content ?? '') : ''))
                    }
                  }}
                >
                  查看本地更新日志（离线兜底）
                </summary>
                <div className="markdown-body mt-2 max-h-80 overflow-y-auto rounded bg-secondary/30 p-3 text-xs">
                  {localChangelog === null ? (
                    <p className="text-muted-foreground">点击加载...</p>
                  ) : localChangelog ? (
                    <ReactMarkdown remarkPlugins={[remarkGfm]}>{localChangelog}</ReactMarkdown>
                  ) : (
                    <p className="text-muted-foreground">未找到本地更新日志</p>
                  )}
                </div>
              </details>
            </div>
          </section>
        </div>
      </div>

      {/* 方案编辑对话框 */}
      <Dialog
        open={showProfileDialog}
        onClose={() => setShowProfileDialog(false)}
        title={editingProfile ? '编辑方案' : '新建方案'}
      >
        <div className="space-y-3">
          <div>
            <label className="mb-1 block text-xs text-muted-foreground">供应商模板（一键预填名称/端点/模型）</label>
            <select
              className="w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm"
              value={profileForm.presetKey}
              onChange={(e) => applyPreset(e.target.value)}
            >
              <option value="">自定义（手动填写）</option>
              {PROVIDER_PRESETS.map((p) => (
                <option key={p.key} value={p.key}>{p.name}</option>
              ))}
            </select>
            {profileForm.presetKey && (
              <p className="mt-1 text-[10px] text-muted-foreground">
                已预填协议/端点/模型列表，可继续修改；保存后也可在「管理模型」中调整
              </p>
            )}
          </div>
          <div>
            <label className="mb-1 block text-xs text-muted-foreground">方案名称</label>
            <Input value={profileForm.name} onChange={(e) => setProfileForm({ ...profileForm, name: e.target.value })} placeholder="如：硅基流动" />
          </div>
          <div>
            <label className="mb-1 block text-xs text-muted-foreground">供应商协议</label>
            <select
              className="w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm"
              value={profileForm.provider}
              onChange={(e) => setProfileForm({ ...profileForm, provider: e.target.value as ApiProfile['provider'], presetKey: '' })}
            >
              <option value="deepseek">DeepSeek 官方</option>
              <option value="siliconflow">硅基流动</option>
              <option value="openai">OpenAI 兼容（自定义供应商）</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs text-muted-foreground">API 端点（Base URL）</label>
            <Input value={profileForm.baseUrl} onChange={(e) => setProfileForm({ ...profileForm, baseUrl: e.target.value })} placeholder="https://api.siliconflow.cn/v1" />
          </div>
          <div>
            <label className="mb-1 block text-xs text-muted-foreground">API Key</label>
            <Input type="password" value={profileForm.apiKey} onChange={(e) => setProfileForm({ ...profileForm, apiKey: e.target.value })} placeholder="sk-..." />
          </div>
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            <input
              type="checkbox"
              checked={profileForm.echoReasoning !== false}
              onChange={(e) => setProfileForm({ ...profileForm, echoReasoning: e.target.checked })}
            />
            工具轮次回传思维链（reasoning_content）
          </label>
          <p className="-mt-2 text-[10px] text-muted-foreground">
            默认按供应商推断；OpenAI 兼容渠道若报错请关闭
          </p>
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            <input
              type="checkbox"
              checked={profileForm.failoverEnabled}
              onChange={(e) => setProfileForm({ ...profileForm, failoverEnabled: e.target.checked })}
            />
            参与自动切换（failover 队列）
          </label>
          <div className="flex justify-end gap-2">
            <Button variant="outline" size="sm" onClick={() => setShowProfileDialog(false)}>取消</Button>
            <Button variant="primary" size="sm" onClick={saveProfile} disabled={!profileForm.name.trim() || !profileForm.baseUrl.trim()}>保存</Button>
          </div>
        </div>
      </Dialog>

      {/* 模型管理对话框 */}
      <Dialog
        open={showModelDialog}
        onClose={() => setShowModelDialog(false)}
        title={`管理模型 - ${modelDialogProfile?.name || ''}`}
      >
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={handleFetchModels}
              disabled={fetchState?.busy || testState?.busy}
            >
              <RefreshCw size={13} className={`mr-1 ${fetchState?.busy ? 'animate-spin' : ''}`} /> 从供应商拉取模型列表
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={handleTestConnection}
              disabled={testState?.busy || fetchState?.busy}
            >
              <Wifi size={13} className="mr-1" /> 测试连接
            </Button>
          </div>
          {fetchState && (
            <p className={`text-[11px] ${fetchState.ok ? 'text-green-600' : 'text-destructive'}`}>{fetchState.msg}</p>
          )}
          {testState && (
            <p className={`text-[11px] ${testState.ok ? 'text-green-600' : 'text-destructive'}`}>{testState.msg}</p>
          )}
          {modelDraft.map((m, idx) => (
            <div key={idx} className="space-y-1.5 rounded-md border border-border p-2.5">
              <div className="flex items-center gap-2">
                <Input className="flex-1" value={m.id} placeholder="模型 ID（如 deepseek-ai/DeepSeek-V4-Flash）" onChange={(e) => updateModelDraft(idx, { id: e.target.value })} />
                <Input className="w-28" value={m.label} placeholder="显示名" onChange={(e) => updateModelDraft(idx, { label: e.target.value })} />
                <Button variant="ghost" size="sm" onClick={() => removeModelRow(idx)}><Trash2 size={13} className="text-destructive" /></Button>
              </div>
              <div className="flex items-center gap-3">
                <label className="flex items-center gap-1 text-[11px] text-muted-foreground">
                  输出上限
                  <Input type="number" className="w-24" value={String(m.maxOutput)} onChange={(e) => updateModelDraft(idx, { maxOutput: parseInt(e.target.value) || 0 })} />
                </label>
                <label className="flex items-center gap-1 text-[11px] text-muted-foreground">
                  上下文
                  <Input type="number" className="w-24" value={String(m.maxContext)} onChange={(e) => updateModelDraft(idx, { maxContext: parseInt(e.target.value) || 0 })} />
                </label>
                <label className="flex items-center gap-1 text-[11px] text-muted-foreground">
                  <input type="checkbox" checked={!!m.supportsThinking} onChange={(e) => updateModelDraft(idx, { supportsThinking: e.target.checked })} />
                  支持思考
                </label>
              </div>
              <div className="flex items-center gap-2">
                <label className="text-[11px] text-muted-foreground">思考协议</label>
                <select
                  className="flex-1 rounded-md border border-border bg-background px-2 py-1 text-xs"
                  value={m.thinkingProfile || ''}
                  onChange={(e) => updateModelDraft(idx, { thinkingProfile: e.target.value as ProfileModel['thinkingProfile'] })}
                >
                  <option value="">自动推断</option>
                  <option value="deepseek">DeepSeek 官方（thinking.type + 档位）</option>
                  <option value="sf_bool">硅基流动 V4（enable_thinking + 档位）</option>
                  <option value="sf_bool_no_effort">硅基流动（仅开/关，无档位）</option>
                  <option value="none">无思考参数（R1/不支持）</option>
                </select>
              </div>
            </div>
          ))}
          <Button variant="outline" size="sm" onClick={addModelRow}><Plus size={14} className="mr-1" /> 新增模型</Button>
          <div className="flex justify-end gap-2">
            <Button variant="outline" size="sm" onClick={() => setShowModelDialog(false)}>取消</Button>
            <Button variant="primary" size="sm" onClick={saveModelDialog} disabled={modelDraft.length === 0}>保存</Button>
          </div>
        </div>
      </Dialog>

      {/* 模板编辑对话框 */}
      <Dialog
        open={showTemplateDialog}
        onClose={() => setShowTemplateDialog(false)}
        title={editingTemplate ? '编辑模板' : '新建模板'}
      >
        <div className="space-y-3">
          <div>
            <label className="mb-1 block text-xs text-muted-foreground">模板名称</label>
            <Input value={tplName} onChange={(e) => setTplName(e.target.value)} placeholder="模板名称" />
          </div>
          <div>
            <label className="mb-1 block text-xs text-muted-foreground">模板内容</label>
            <Textarea
              value={tplContent}
              onChange={(e) => setTplContent(e.target.value)}
              rows={6}
              placeholder="提示词内容..."
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" size="sm" onClick={() => setShowTemplateDialog(false)}>
              取消
            </Button>
            <Button variant="primary" size="sm" onClick={saveTemplate} disabled={!tplName.trim() || !tplContent.trim()}>
              {editingTemplate ? '更新' : '创建'}
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  )
}

/** 可复用的提示词编辑器：含编辑区、查看默认值折叠、重置按钮 */
function PromptEditor({
  label,
  value,
  defaultValue,
  onChange,
  rows = 5,
  hint,
}: {
  label: string
  value: string
  defaultValue: string
  onChange: (v: string) => void
  rows?: number
  hint?: string
}) {
  const [showDefault, setShowDefault] = useState(false)
  const isCustomized = value.trim().length > 0 && value !== defaultValue

  return (
    <div className="rounded-md border border-border p-3">
      <div className="mb-1 flex items-center justify-between">
        <label className="text-xs font-medium text-foreground">{label}</label>
        <div className="flex items-center gap-2">
          {isCustomized && (
            <span className="rounded bg-amber-500/10 px-1.5 py-0.5 text-[10px] text-amber-600">
              已自定义
            </span>
          )}
          <button
            onClick={() => setShowDefault(!showDefault)}
            className="flex items-center gap-0.5 text-[11px] text-muted-foreground hover:text-foreground"
          >
            {showDefault ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
            查看默认值
          </button>
          {value && (
            <button
              onClick={() => onChange('')}
              className="text-[11px] text-muted-foreground hover:text-foreground"
            >
              清空（恢复默认）
            </button>
          )}
        </div>
      </div>
      {hint && (
        <p className="mb-1 text-[10px] text-muted-foreground/70">{hint}</p>
      )}
      <Textarea
        value={value}
        onChange={(e) => onChange(e.target.value)}
        rows={rows}
        placeholder="留空使用默认提示词..."
        className="font-mono text-xs"
      />
      {showDefault && (
        <pre className="mt-2 max-h-48 overflow-y-auto rounded bg-secondary/30 p-2 text-[11px] text-muted-foreground whitespace-pre-wrap">
          {defaultValue}
        </pre>
      )}
    </div>
  )
}
