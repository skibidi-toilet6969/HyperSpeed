export type AgentMode = 'agent' | 'quest'

export type PermissionMode = 'full' | 'review'

export type ConversationStatus = 'idle' | 'running' | 'waiting_approval' | 'done' | 'failed'

export type PanelTab = 'overview' | 'review' | 'files' | 'wiki'

export type ToolName =
  | 'list_dir'
  | 'read_file'
  | 'write_file'
  | 'edit_file'
  | 'search_text'
  | 'run_command'
  | 'spawn_subagent'

export type ToolStatus = 'running' | 'awaiting_approval' | 'done' | 'error' | 'rejected' | 'cancelled'

export interface UserItem {
  id: string
  kind: 'user'
  text: string
}

export interface AssistantItem {
  id: string
  kind: 'assistant'
  text: string
  streaming?: boolean
}

export interface ToolItem {
  id: string
  kind: 'tool'
  callId: string
  batchId: string
  name: ToolName
  args: Record<string, unknown>
  status: ToolStatus
  result?: string
  expanded?: boolean
}

export interface SubagentItem {
  id: string
  kind: 'subagent'
  callId: string
  batchId: string
  task: string
  status: 'running' | 'done' | 'error' | 'rejected' | 'cancelled'
  actions: number
  answer?: string
}

export interface ApprovalItem {
  id: string
  kind: 'approval'
  requestId: string
  callId: string
  tool: ToolName
  title: string
  detail: string
  status: 'pending' | 'approved' | 'rejected'
}

export interface NoticeItem {
  id: string
  kind: 'notice'
  level: 'info' | 'warning' | 'error'
  text: string
}

export type ConversationItem =
  | UserItem
  | AssistantItem
  | ToolItem
  | SubagentItem
  | ApprovalItem
  | NoticeItem

export type QuestStatus =
  | 'draft'
  | 'spec_ready'
  | 'running'
  | 'review'
  | 'applied'
  | 'discarded'
  | 'failed'

export interface QuestState {
  status: QuestStatus
  goal: string
  spec: string
  error?: string
  worktreePath?: string
  baseCommit?: string
  changedFiles?: string[]
  diff?: string
  additions?: number
  deletions?: number
}

export interface Conversation {
  id: string
  projectId: string
  title: string
  mode: AgentMode
  permissionMode?: PermissionMode
  status: ConversationStatus
  items: ConversationItem[]
  quest?: QuestState
  createdAt: number
  updatedAt: number
}

export interface Project {
  id: string
  path: string
  name: string
  collapsed: boolean
}

export type Provider = 'openai' | 'anthropic'

export type KeyStorage = 'encrypted' | 'memory' | 'none'

export interface SettingsView {
  provider: Provider
  baseUrl: string
  model: string
  hasApiKey: boolean
  keyStorage: KeyStorage
}

export interface SettingsInput {
  provider?: Provider
  baseUrl: string
  model: string
  /** Only present when the user typed a new key. */
  apiKey?: string
  /** Clear the stored key when true. */
  clearApiKey?: boolean
}

export interface HistoryData {
  projects: Project[]
  conversations: Conversation[]
}

export interface PendingChange {
  requestId: string
  callId: string
  path: string
  tool: 'write_file' | 'edit_file'
  beforeText: string
  afterText: string
  additions: number
  deletions: number
}

export interface DirEntry {
  name: string
  path: string
  kind: 'file' | 'dir'
}

export interface FileTree {
  path: string
  entries: DirEntry[]
}

export type RunKind = 'agent' | 'quest-spec' | 'quest-run'

export interface RunInput {
  kind: RunKind
  conversationId: string
  projectPath: string
  items: ConversationItem[]
  mode: AgentMode
  permissionMode?: PermissionMode
  goal?: string
  spec?: string
}

export interface ActionResult {
  ok: boolean
  error?: string
}

export type AgentEvent =
  | { type: 'status'; conversationId: string; status: ConversationStatus }
  | { type: 'assistant_start'; conversationId: string; itemId: string }
  | { type: 'assistant_delta'; conversationId: string; itemId: string; delta: string }
  | { type: 'assistant_end'; conversationId: string; itemId: string; text: string }
  | { type: 'tool_start'; conversationId: string; item: ToolItem }
  | {
      type: 'tool_update'
      conversationId: string
      itemId: string
      patch: Partial<Pick<ToolItem, 'status' | 'result'>>
    }
  | {
      type: 'approval_request'
      conversationId: string
      item: ApprovalItem
      change?: PendingChange
    }
  | { type: 'approval_resolved'; conversationId: string; requestId: string; approved: boolean }
  | { type: 'subagent_start'; conversationId: string; item: SubagentItem }
  | {
      type: 'subagent_update'
      conversationId: string
      itemId: string
      status?: SubagentItem['status']
      actions?: number
      answer?: string
    }
  | { type: 'notice'; conversationId: string; item: NoticeItem }
  | { type: 'quest_state'; conversationId: string; quest: QuestState }
  | { type: 'run_end'; conversationId: string; status: ConversationStatus }

export interface HyperSpeedApi {
  getSettings(): Promise<SettingsView>
  saveSettings(input: SettingsInput): Promise<SettingsView>
  openFolderDialog(): Promise<string | null>
  loadHistory(): Promise<HistoryData>
  saveProject(project: Project): Promise<void>
  saveConversation(conversation: Conversation): Promise<void>
  setActiveProject(path: string | null): Promise<void>
  readDir(projectPath: string, relPath: string): Promise<FileTree>
  readFile(projectPath: string, relPath: string): Promise<string>
  writeFile(projectPath: string, relPath: string, content: string): Promise<void>
  startRun(input: RunInput): Promise<ActionResult>
  stopRun(conversationId: string): Promise<void>
  respondApproval(requestId: string, approved: boolean): Promise<void>
  approveQuestSpec(
    conversationId: string,
    projectPath: string,
    goal: string,
    spec: string,
    permissionMode?: PermissionMode
  ): Promise<ActionResult>
  applyQuest(conversationId: string, projectPath: string, quest: QuestState): Promise<ActionResult>
  discardQuest(conversationId: string, projectPath: string, quest: QuestState): Promise<void>
  generateWiki(projectPath: string): Promise<ActionResult>
  listWikiPages(projectPath: string): Promise<string[]>
  readWikiPage(projectPath: string, name: string): Promise<string | null>
  getMonacoWorkerUrl(): Promise<string>
  getMonacoWorkerUrlSync(): string
  onAgentEvent(callback: (event: AgentEvent) => void): () => void
}

export const DEFAULT_PROVIDER: Provider = 'openai'
export const DEFAULT_BASE_URL = 'https://api.deepseek.com'
export const DEFAULT_ANTHROPIC_BASE_URL = 'https://api.deepseek.com/anthropic'
export const DEFAULT_MODEL = 'deepseek-v4-flash'
