// 核心类型定义（从桌面端 src/types/index.ts 精简复用）

export interface Workspace {
  id: string
  name: string
  policies?: Record<string, unknown>
  createdAt: number
}

export interface Novel {
  id: string
  title: string
  workspaceId: string
  createdAt: number
  updatedAt: number
}

export interface Chapter {
  id: string
  novelId: string
  chapterNumber: number
  title: string
  summary?: string
  charCount?: number
  content?: string
  createdAt: number
  updatedAt: number
}

export interface StoryCard {
  id: string
  workspaceId: string
  type: 'character' | 'scene' | 'setting' | 'timeline' | 'item'
  name: string
  aliases: string
  content: string
  pinned: boolean
  version: number
  updatedAt: number
}

export interface Inspiration {
  id: string
  novelId: string
  workspaceId: string
  title: string
  tags: string
  pinned: boolean
  content?: string
  createdAt: number
  updatedAt: number
}

export interface Conversation {
  id: string
  title: string
  workspaceId: string
  createdAt: number
  updatedAt: number
}

export interface Message {
  id: string
  conversationId: string
  role: 'user' | 'assistant' | 'system'
  content: string
  reasoningContent?: string
  timestamp: number
}

// SSE 事件类型（与 wsProtocol.js EventType 对齐）
export interface SSEEvent {
  type: string
  seq: number
  sessionId: string
  data: Record<string, unknown>
  timestamp: number
}

// 远程配置
export interface RemoteConfig {
  deviceId: string
  relayServer: string
  remoteEnabled: boolean
  remoteMode: string
  hasToken: boolean
}

// 配对结果
export interface PairResult {
  token: string
  deviceId: string
  expiresIn: number
}
