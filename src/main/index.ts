import { app, shell, BrowserWindow, ipcMain, dialog } from 'electron'
import { join } from 'path'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import icon from '../../resources/icon.png?asset'
import { getSettingsView, saveSettings } from './settings'
import { loadHistory, saveConversation, saveProject } from './history'
import { normalizeWorkspaceRoot, readDir, readFile, writeFile } from './workspace'
import { activeRuns, resolveApproval, startAgentRun } from './agent'
import {
  activeQuests,
  applyQuest,
  approveQuestSpec,
  discardQuest,
  generateQuestSpec,
  saveQuestState
} from './quest'
import { generateWiki, listWikiPages, readWikiPage } from './wiki'
import { getMonacoWorkerUrl, getMonacoWorkerUrlSync } from './monaco'
import type {
  ActionResult,
  AgentEvent,
  Conversation,
  PermissionMode,
  Project,
  QuestState,
  RunInput,
  SettingsInput
} from '../shared/types'

let mainWindow: BrowserWindow | null = null
let activeProjectPath: string | null = null

function emitAgentEvent(event: AgentEvent): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('agent:event', event)
  }
}

function registerIpc(): void {
  ipcMain.handle('settings:get', () => getSettingsView())
  ipcMain.handle('settings:save', (_event, input: SettingsInput) => saveSettings(input))

  ipcMain.handle('project:open-dialog', async () => {
    if (!mainWindow) return null
    const result = await dialog.showOpenDialog(mainWindow, {
      properties: ['openDirectory']
    })
    if (result.canceled || result.filePaths.length === 0) return null
    const path = normalizeWorkspaceRoot(result.filePaths[0])
    activeProjectPath = path
    return path
  })

  ipcMain.handle('history:load', () => loadHistory())
  ipcMain.handle('history:save-project', (_event, project: Project) => {
    saveProject(project)
  })
  ipcMain.handle('history:save-conversation', (_event, conversation: Conversation) => {
    saveConversation(conversation)
  })
  ipcMain.handle('project:set-active', async (_event, path: string | null) => {
    activeProjectPath = path ? normalizeWorkspaceRoot(path) : null
  })

  ipcMain.handle('workspace:read-dir', async (_event, projectPath: string, relPath: string) => {
    return readDir(projectPath, relPath)
  })
  ipcMain.handle('workspace:read-file', async (_event, projectPath: string, relPath: string) => {
    return readFile(projectPath, relPath)
  })
  ipcMain.handle(
    'workspace:write-file',
    async (_event, projectPath: string, relPath: string, content: string) => {
      return writeFile(projectPath, relPath, content)
    }
  )

  ipcMain.handle('agent:start', async (_event, input: RunInput): Promise<ActionResult> => {
    if (input.kind === 'quest-spec') {
      const goal = input.goal ?? input.items.find((i) => i.kind === 'user')?.text ?? ''
      if (!goal) return { ok: false, error: 'Quest goal is required.' }
      const res = await generateQuestSpec(input.conversationId, input.projectPath, goal, emitAgentEvent)
      return res.ok ? { ok: true } : { ok: false, error: res.error }
    }
    if (input.kind === 'quest-run') {
      const goal = input.goal ?? ''
      const spec = input.spec ?? ''
      return approveQuestSpec(
        input.conversationId,
        input.projectPath,
        goal,
        spec,
        emitAgentEvent,
        input.permissionMode
      )
    }
    return startAgentRun(input, emitAgentEvent)
  })

  ipcMain.handle('agent:stop', async (_event, conversationId: string) => {
    const run = activeRuns.get(conversationId)
    if (!run) return
    run.controller.abort()
    for (const [, pending] of run.pendingApprovals) {
      pending.resolve(false)
    }
    run.pendingApprovals.clear()
  })

  ipcMain.handle('agent:approval', async (_event, requestId: string, approved: boolean) => {
    for (const run of activeRuns.values()) {
      resolveApproval(run, requestId, approved)
    }
  })

  ipcMain.handle(
    'quest:approve-spec',
    async (
      _event,
      conversationId: string,
      projectPath: string,
      goal: string,
      spec: string,
      permissionMode?: PermissionMode
    ) => {
      return approveQuestSpec(
        conversationId,
        projectPath,
        goal,
        spec,
        emitAgentEvent,
        permissionMode
      )
    }
  )

  ipcMain.handle('quest:apply', async (_event, conversationId: string, projectPath: string, quest: QuestState) => {
    const result = await applyQuest(conversationId, projectPath, quest)
    if (result.ok) {
      const updated: QuestState = {
        ...quest,
        status: 'applied'
      }
      emitAgentEvent({ type: 'quest_state', conversationId, quest: updated })
    }
    return result
  })

  ipcMain.handle('quest:discard', async (_event, conversationId: string, projectPath: string, quest: QuestState) => {
    await discardQuest(projectPath, quest.worktreePath ?? activeQuests.get(conversationId)?.worktreePath)
    emitAgentEvent({
      type: 'quest_state',
      conversationId,
      quest: { ...quest, status: 'discarded' }
    })
    activeQuests.delete(conversationId)
    saveQuestState(conversationId, {
      conversationId,
      projectPath,
      pendingChanges: []
    })
  })

  ipcMain.handle('wiki:generate', async (_event, projectPath: string): Promise<ActionResult> => {
    return generateWiki(projectPath)
  })
  ipcMain.handle('wiki:list', async (_event, projectPath: string): Promise<string[]> => {
    return listWikiPages(projectPath)
  })
  ipcMain.handle('wiki:read', async (_event, projectPath: string, name: string): Promise<string | null> => {
    return readWikiPage(projectPath, name)
  })

  ipcMain.handle('monaco:worker-url', () => getMonacoWorkerUrl())
  ipcMain.on('monaco:worker-url-sync', (event) => {
    event.returnValue = getMonacoWorkerUrlSync()
  })
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: '#0F1012',
    title: 'HyperSpeed',
    ...(process.platform === 'linux' ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  })

  mainWindow.on('ready-to-show', () => {
    mainWindow?.show()
  })

  mainWindow.on('closed', () => {
    mainWindow = null
  })

  mainWindow.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
    return { action: 'deny' }
  })

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

app.whenReady().then(() => {
  electronApp.setAppUserModelId('com.hyperspeed.app')

  registerIpc()

  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  createWindow()


  app.on('activate', function () {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

export { mainWindow, activeProjectPath }
