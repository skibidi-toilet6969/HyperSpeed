import { contextBridge, ipcRenderer } from 'electron'
import type {
  ActionResult,
  AgentEvent,
  Conversation,
  FileTree,
  HistoryData,
  HyperSpeedApi,
  Project,
  RunInput,
  SettingsInput,
  SettingsView
} from '../shared/types'

const api: HyperSpeedApi = {
  getSettings: () => ipcRenderer.invoke('settings:get') as Promise<SettingsView>,
  saveSettings: (input: SettingsInput) =>
    ipcRenderer.invoke('settings:save', input) as Promise<SettingsView>,
  openFolderDialog: () => ipcRenderer.invoke('project:open-dialog') as Promise<string | null>,
  loadHistory: () => ipcRenderer.invoke('history:load') as Promise<HistoryData>,
  saveProject: (project: Project) => ipcRenderer.invoke('history:save-project', project),
  saveConversation: (conversation: Conversation) =>
    ipcRenderer.invoke('history:save-conversation', conversation),
  setActiveProject: (path: string | null) => ipcRenderer.invoke('project:set-active', path),
  readDir: (projectPath: string, relPath: string) =>
    ipcRenderer.invoke('workspace:read-dir', projectPath, relPath) as Promise<FileTree>,
  readFile: (projectPath: string, relPath: string) =>
    ipcRenderer.invoke('workspace:read-file', projectPath, relPath) as Promise<string>,
  writeFile: (projectPath: string, relPath: string, content: string) =>
    ipcRenderer.invoke('workspace:write-file', projectPath, relPath, content),
  startRun: (input: RunInput) => ipcRenderer.invoke('agent:start', input) as Promise<ActionResult>,
  stopRun: (conversationId: string) => ipcRenderer.invoke('agent:stop', conversationId),
  respondApproval: (requestId: string, approved: boolean) =>
    ipcRenderer.invoke('agent:approval', requestId, approved),
  approveQuestSpec: (conversationId: string) =>
    ipcRenderer.invoke('quest:approve-spec', conversationId) as Promise<ActionResult>,
  applyQuest: (conversationId: string) =>
    ipcRenderer.invoke('quest:apply', conversationId) as Promise<ActionResult>,
  discardQuest: (conversationId: string) =>
    ipcRenderer.invoke('quest:discard', conversationId) as Promise<void>,
  generateWiki: (projectPath: string) =>
    ipcRenderer.invoke('wiki:generate', projectPath) as Promise<ActionResult>,
  listWikiPages: (projectPath: string) =>
    ipcRenderer.invoke('wiki:list', projectPath) as Promise<string[]>,
  readWikiPage: (projectPath: string, name: string) =>
    ipcRenderer.invoke('wiki:read', projectPath, name) as Promise<string | null>,
  onAgentEvent: (callback: (event: AgentEvent) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: AgentEvent): void => {
      callback(payload)
    }
    ipcRenderer.on('agent:event', listener)
    return () => {
      ipcRenderer.removeListener('agent:event', listener)
    }
  }
}

contextBridge.exposeInMainWorld('api', api)
