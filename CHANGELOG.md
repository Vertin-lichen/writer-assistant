# 更新日志

## [1.0.4] - 2026-08-17

### 新增
- **远程协同稳定性修复（A 阶段）**：
  - 手机端 `ensureConnected` 增加并发单例锁，避免切换 Tab 时重复创建多条 WebSocket 导致连接互踢
  - 漫游（LAN ↔ 中转）增加抖动抑制与连续判定，减少 WiFi 探测抖动引发的周期性重建
  - relay/WS 首次建连增加超时保护与快速重试，断网恢复后可自动自愈
  - relay-server 手机连接增加去重日志与旧连接踢除
- **手机端数据自动刷新（B 阶段）**：新增通用 `usePolling` hook，章节/灵感/卡片/对话/创作各 Tab 定时刷新，断线自动退避重试
- **手机端状态持久化（C 阶段）**：当前 Tab 与各页选中项存入 localStorage，刷新页面不丢失上下文
- **桌面端分发（D 阶段）**：安装包纳入手机 PWA 产物，桌面「远程访问」页显示真实连接状态（`localHealthy` / `relayPcConnected`）

### 修复
- 手机端切换板块（如创作 → 章节）偶发连接断开
- 手机端数据不自动刷新、需手动刷新才更新
- 浏览器刷新后回到默认创作模式、丢失当前页面位置

## [1.0.3] - 2026-08-11

### 修复
- **更新检查地址修正**：内置 GitHub 仓库地址改为开源仓库 `github.com/Vertin-lichen/writer-assistant`（1.0.0 ~ 1.0.2 安装包内置的为迁移前的占位地址，联网检查更新已失效，请手动下载本版本；本版本起恢复正常）

### 其他
- 项目正式开源（Public），发布 1.0.0 / 1.0.1 / 1.0.2 / 1.0.3 四个版本 Release

## [1.0.2] - 2026-08-10

### 修复
- **Token 计算与上下文统计完善**：
  - 透传 API 返回的 `reasoning_tokens` 到消息指标（`MessageMetrics.reasoningTokens`），修复 MessageBubble 上「思考 N」标签永远不显示的问题（writingLoop onStreamEnd / useChat finalMetrics / 流式 metrics 均已补齐）
  - TokenBar 新增工具 schema token 计入，与 API `prompt_tokens` 口径对齐（修复工具定义 JSON 未纳入上下文估算导致的低估，创作模式下含 STORY_TOOLS + INSTRUCTION_TOOLS + 可选 SEARCH_TOOLS）
  - 统一客户端 fallback 估算的 tool 消息分类（从 output 改为 input），与服务端 `tokens.js` 对齐；补充 `tool_calls` JSON 计入
- **工具调用上下文持久化**：
  - 创作模式下 AI 的工具调用（id/name/args/result）现在持久化到 `WritingMessage.toolCalls`
  - 下一轮对话构建 agentHistory 时，自动展开带 toolCalls 的 assistant 消息为 [assistant(tool_calls) + 各 tool 消息]，让模型能看到上一轮的工具调用结果（修复跨轮次工具上下文丢失）
  - tool 结果超过 1500 字符时自动截断，避免上下文膨胀
- **灵感工具描述与实际行为一致**：
  - `create_inspiration` / `update_inspiration` / `delete_inspiration` 工具描述从「仅指令模式可用」更正为「指令模式可用；创作模式开启灵感自由访问后也可用」
  - 创作区系统提示词中灵感说明同步更新

## [1.0.1] - 2026-08-08

### 修复
- **安装协议乱码**：修复安装过程中协议页面中文显示为乱码的问题（license.txt 编码由 UTF-8 转为 GBK，适配 NSIS 安装器解码）

## [1.0.0] - 2026-08-08

作家助手 (Writer's Assistant) 首个开源版本。

> 本项目由 DeepSleep 桌面版更名而来，与旧版完全分割，数据目录独立，版本号从 1.0.0 重新计起。

### 新增
- **安装协议页面**：安装过程中新增协议同意环节，声明本软件完全免费开源、数据本地处理、尚未成熟可能存在闪退/数据丢失等风险且不承担责任
- **安装器进程自动关闭**：安装/卸载前自动检测并关闭正在运行的作家助手进程，解决软件运行时无法更新安装的问题
- **灵感自由访问模式**：设置中新增「灵感自由访问」开关。开启后创作 AI 自动读取本作全部灵感注入上下文（无需手动勾选），且创作模式下允许 AI 修改/新增/删除灵感笔记；关闭时保持默认行为（手动勾选 + 关键词触发注入，创作模式只读）
- **更新日志本地兜底**：设置页「关于」区块新增「查看本地更新日志（离线兜底）」入口，联网检查失败时可查看打包内置的 CHANGELOG

### 变更
- 软件更名：DeepSleep → 作家助手 (Writer's Assistant)
- 应用标识、数据目录、安装路径全部独立，与旧版 DeepSleep 完全分割
- 更换客户端图标
- 开源协议：MIT

### 已知风险
本软件尚未完全成熟，部分功能与兼容适配未经充分检验，可能存在闪退、数据丢失等问题。建议定期导出备份重要数据。
