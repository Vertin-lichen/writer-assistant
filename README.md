# 作家助手 (Writer's Assistant)

> AI 对话与长篇小说创作的桌面端工作站，基于 Electron + React + DeepSeek V4 构建。

作家助手是一款面向小说作者的 AI 创作桌面应用，将「AI 对话」「长篇连载管理」「设定卡片维护」「灵感笔记」整合为一体化工作流。内置 Agent 工具调用能力，AI 可自主读取章节、检索设定、维护卡片，让创作者专注于故事本身。

## 功能特性

### AI 对话
- 多工作区隔离，每个工作区独立管理对话与小说
- 流式输出，支持思考过程（reasoning）展示
- 文档上传解析（PDF / DOCX / TXT / Markdown）
- 精确 Token 计数（内置 DeepSeek 官方 tokenizer）

### 小说创作
- **聊天式创作区**：输入大纲即可生成章节正文，系统自动判定成稿并保存，无需手动点「定稿」
- **双模式切换**：写作模式（生成正文）与指令模式（维护设定）隔离，互不干扰
- **多会话管理**：同一本小说可保留多条创作会话，随时切换
- **上下文组装**：自动注入卷总结、章节索引、命中卡片、近期正文，保持文风连贯
- **Token 预算裁剪**：超预算时按优先级截断，保证上下文不溢出

### 设定卡片系统
- 五类卡片：角色 / 场景 / 设定 / 时间线 / 物品
- AI 自动维护：新角色出场自动建卡，既有角色状态变化自动更新
- 别名系统：小说中不同称呼自动关联同一张卡片
- 卡片合并：AI 判定同一对象后主动合并，别名取并集
- 版本留痕：每次变更记录修订历史，支持回滚

### 灵感笔记
- 记录未定稿的剧情想法、伏笔、名场面
- **自由访问模式**（可选）：开启后创作 AI 自动读取全部灵感注入上下文，且允许在创作模式下改写灵感
- 默认模式：灵感仅在手动勾选或聊天命中关键词（灵感/伏笔/剧情走向等）时注入，保护上下文

### 记忆层级
- **章节摘要**：每章 150 字摘要
- **小卷总结**：每 5 章一段卷总结
- **大卷总结**：每 10 章一段大卷总结
- 导入已有作品时自动回填各层记忆

### 联网检索（可选）
- 集成百度千帆 AI 搜索，创作时可联网查资料
- 单轮预算控制（搜索次数 / 抓取次数可配）
- 网页正文抓取与摘要注入

### 远程协同与移动端访问
- **双模式连接**：局域网直连（LAN）与外网中转（Relay）自动切换，WiFi 环境下自动走局域网直连，不在同一网络时自动切换至中转服务器
- **手机端 PWA**：配套移动端渐进式 Web 应用，手机浏览器即可访问，无需安装
- **实时同步**：桌面端与手机端通过 WebSocket 长连接实时同步数据，支持切换板块、数据刷新、状态持久化
- **连接稳定性**：断线自动重连、抖动抑制、并发单例锁，确保多 Tab 切换不互踢
- **中转服务器**：可选自建 `relay-server` 中转服务，实现跨网络访问（Nginx 配置示例内置）

### 多 API 方案
- 支持 DeepSeek 官方、硅基流动、智谱、百炼、火山、Moonshot、Groq、Ollama 等供应商
- 一键切换方案，请求失败自动 failover
- 内置供应商模板，新建方案时自动预填端点与模型列表

### 其他
- **Agent 日志系统**：详细记录 API 调用、工具调用、卡片/章节变更，支持回滚与监测
- **远程访问面板**：设置页展示实时连接状态（`localHealthy` / `relayPcConnected`），支持一键配对
- **更新检查**：启动时静默检查 GitHub Releases，展示最新版本与更新日志
- **错误边界**：渲染异常时显示错误信息与重载按钮，不再白屏

## 下载安装

前往 [Releases 页面](https://github.com/Vertin-lichen/writer-assistant/releases) 下载最新版安装包（Windows NSIS 安装程序）。

> 应用内「设置 → 关于」会自动联网检查更新。

## 开发指南

### 环境要求

- Node.js >= 18
- npm >= 9

### 安装依赖

```bash
npm install
```

### 开发模式

```bash
# 启动 Vite 开发服务器 + Electron
npm run electron:dev
```

### 构建安装包

```bash
npm run electron:build
```

构建产物输出到 `release/` 目录（版本化构建时为 `release-v<版本号>/`）。

### 部署中转服务器（可选）

如需外网远程访问，可部署配套的 `relay-server`：

```bash
cd relay-server
npm install
# 配置 Nginx 反代（参考 nginx.conf.example）
node index.js
```

## 技术栈

| 层 | 技术 |
|---|---|
| 框架 | Electron 31 |
| 前端 | React 18 + TypeScript 5 |
| 构建 | Vite 5 + electron-builder |
| 样式 | Tailwind CSS 3 |
| 状态 | React Hooks（无重型状态库） |
| 存储 | electron-store（元数据）+ 文件系统（章节正文） |
| AI | DeepSeek V4（思考协议适配）|
| 检索 | 百度千帆 AI 搜索 + cheerio 网页抓取 |
| Token | DeepSeek 官方 tokenizer（纯 JS 实现） |
| 远程协同 | WebSocket + relay-server（中转代理）+ Nginx |

## 项目结构

```
.
├── electron/                # Electron 主进程
│   ├── main.js             # 主进程入口、IPC 注册、设置迁移
│   ├── preload.js          # 预加载脚本（contextBridge）
│   ├── store.js            # electron-store 数据存储
│   ├── migrate.js          # 数据版本迁移
│   ├── repo/               # 各数据模块的 IPC 实现
│   │   ├── chapters.js     # 章节（正文外迁到文件）
│   │   ├── inspirations.js # 灵感笔记
│   │   ├── storyCards.js   # 设定卡片
│   │   ├── storyTools.js   # AI 只读工具（get_outline 等）
│   │   ├── searchTools.js  # 联网检索
│   │   ├── agentLogs.js    # Agent 日志
│   │   └── ...
│   └── assets/
│       └── deepseek_tokenizer/  # DeepSeek 官方 tokenizer 词表
├── src/                    # React 渲染进程
│   ├── components/
│   │   ├── chat/           # AI 对话区
│   │   ├── writing/        # 创作区（聊天式）
│   │   ├── novel/          # 小说管理、章节编辑、灵感笔记
│   │   ├── cards/          # 设定卡片
│   │   ├── settings/       # 设置页
│   │   ├── logs/           # Agent 日志查看
│   │   └── common/         # 通用组件
│   ├── lib/
│   │   ├── agent/          # Agent Loop、工具定义、提示词
│   │   ├── api.ts          # API 调用层（流式、多方案 failover）
│   │   └── ...
│   ├── hooks/              # React Hooks
│   └── types/              # TypeScript 类型定义
├── mobile-web/             # 手机端 PWA（Vite + React）
├── relay-server/           # 可选中转服务器（Node.js + WebSocket）
├── build/                  # electron-builder 配置（installer.nsh）
├── public/                 # 静态资源（图标）
└── package.json
```

## 配置说明

首次启动后，前往「设置」配置：

1. **API 方案**：点击「添加硅基流动方案」或「新建方案」，填入 Base URL 与 API Key
2. **模型选择**：在方案卡片中选择或输入模型 ID
3. **响应模式**：快速 / 思考 / 深度思考（按模型能力自动对齐档位）
4. **联网检索**（可选）：配置百度千帆 AI 搜索 API Key 后启用
5. **灵感自由访问**（可选）：开启后创作 AI 自动读取全部灵感并可改写
6. **远程访问**（可选）：在「远程访问」页开启服务，手机相机扫描配对二维码即可自动连接，也可手动输入地址与配对码

所有数据存储在系统标准用户数据目录（`userData`），不与服务器同步，完全本地化。

## 使用教程

从创建小说、编写大纲到章节发布的全流程图文教程正在编写中，敬请期待 —— 在此之前可先参考上文「配置说明」完成基础设置并开始体验。

## 更新日志

见 [CHANGELOG.md](CHANGELOG.md)。应用内「设置 → 关于」会自动联网获取 GitHub Releases 的最新更新日志。

## 开源协议

[MIT License](LICENSE)

## 致谢

- [DeepSeek](https://www.deepseek.com/) — V4 模型与官方 tokenizer
- [Electron](https://www.electronjs.org/) / [React](https://react.dev/) / [Vite](https://vitejs.dev/)
