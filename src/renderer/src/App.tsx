import { useCallback, useEffect, useRef, useState, type JSX } from 'react'
import type {
  AgentEvent,
  AgentMode,
  Conversation,
  ConversationItem,
  PanelTab,
  PendingChange,
  PermissionMode,
  Project,
  QuestState,
  RunInput,
  SettingsView
} from '../../shared/types'
import { DEFAULT_BASE_URL, DEFAULT_MODEL, DEFAULT_PROVIDER } from '../../shared/types'
import Sidebar from './Sidebar'
import ConversationView from './Conversation'
import Composer from './Composer'
import SidePanel from './SidePanel'
import Settings from './Settings'

export function uid(): string {
  return typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2) + Date.now().toString(36)
}

export function titleFromText(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  return clean.slice(0, 40)
}

function projectNameFromPath(path: string): string {
  const parts = path.replace(/[\\/]+$/, '').split(/[\\/]/)
  return parts[parts.length - 1] || path
}

function applyEventToConversation(
  conv: Conversation,
  event: AgentEvent,
  pendingChanges: PendingChange[]
): { conv: Conversation; pendingChanges: PendingChange[] } {
  let items = [...conv.items]
  let status = conv.status
  let quest = conv.quest
  let nextPending = pendingChanges

  const upsertItem = (id: string, updater: (item: ConversationItem | undefined) => ConversationItem | null): void => {
    const idx = items.findIndex((i) => i.id === id)
    if (idx === -1) {
      const item = updater(undefined)
      if (item) items = [...items, item]
    } else {
      const updated = updater(items[idx])
      if (updated) {
        items = items.map((i, k) => (k === idx ? updated : i))
      } else {
        items = items.filter((_, k) => k !== idx)
      }
    }
  }

  switch (event.type) {
    case 'status': {
      status = event.status
      break
    }
    case 'assistant_start': {
      upsertItem(event.itemId, () => ({
        id: event.itemId,
        kind: 'assistant',
        text: '',
        streaming: true
      }))
      break
    }
    case 'assistant_delta': {
      upsertItem(event.itemId, (existing) => {
        if (existing && existing.kind === 'assistant') {
          return { ...existing, text: existing.text + event.delta, streaming: true }
        }
        return { id: event.itemId, kind: 'assistant', text: event.delta, streaming: true }
      })
      break
    }
    case 'assistant_end': {
      upsertItem(event.itemId, () => ({
        id: event.itemId,
        kind: 'assistant',
        text: event.text,
        streaming: false
      }))
      break
    }
    case 'tool_start': {
      upsertItem(event.item.id, () => ({ ...event.item }))
      break
    }
    case 'tool_update': {
      upsertItem(event.itemId, (existing) => {
        if (existing && existing.kind === 'tool') {
          return { ...existing, ...event.patch }
        }
        return existing ?? null
      })
      break
    }
    case 'approval_request': {
      upsertItem(event.item.id, () => ({ ...event.item }))
      if (event.change) {
        nextPending = [...nextPending.filter((c) => c.requestId !== event.change!.requestId), event.change]
      }
      status = 'waiting_approval'
      break
    }
    case 'approval_resolved': {
      items = items.map((i) =>
        i.kind === 'approval' && i.requestId === event.requestId
          ? { ...i, status: event.approved ? 'approved' : 'rejected' }
          : i
      )
      nextPending = nextPending.filter((c) => c.requestId !== event.requestId)
      if (status === 'waiting_approval') status = 'running'
      break
    }
    case 'subagent_start': {
      upsertItem(event.item.id, () => ({ ...event.item }))
      break
    }
    case 'subagent_update': {
      upsertItem(event.itemId, (existing) => {
        if (existing && existing.kind === 'subagent') {
          return {
            ...existing,
            ...(event.status !== undefined ? { status: event.status } : {}),
            ...(event.actions !== undefined ? { actions: event.actions } : {}),
            ...(event.answer !== undefined ? { answer: event.answer } : {})
          }
        }
        return existing ?? null
      })
      break
    }
    case 'notice': {
      upsertItem(event.item.id, () => ({ ...event.item }))
      break
    }
    case 'quest_state': {
      quest = event.quest
      break
    }
    case 'run_end': {
      status = event.status
      break
    }
  }

  return {
    conv: { ...conv, items, status, quest, updatedAt: Date.now() },
    pendingChanges: nextPending
  }
}

function App(): JSX.Element {
  const [projects, setProjects] = useState<Project[]>([])
  const [conversations, setConversations] = useState<Conversation[]>([])
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null)
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null)
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [panelOpen, setPanelOpen] = useState(false)
  const [panelTab, setPanelTab] = useState<PanelTab>('overview')
  const [narrow, setNarrow] = useState(() => window.innerWidth < 1100)
  const [runningConvId, setRunningConvId] = useState<string | null>(null)
  const [draftMode, setDraftMode] = useState<AgentMode>('agent')
  const [draftPermissionMode, setDraftPermissionMode] = useState<PermissionMode>('full')
  const [settings, setSettings] = useState<SettingsView>({
    provider: DEFAULT_PROVIDER,
    baseUrl: DEFAULT_BASE_URL,
    model: DEFAULT_MODEL,
    hasApiKey: false,
    keyStorage: 'none'
  })
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [pendingChanges, setPendingChanges] = useState<PendingChange[]>([])
  const [confirmNotice, setConfirmNotice] = useState<string | null>(null)

  const prevNarrow = useRef(window.innerWidth < 1100)
  const conversationsRef = useRef<Conversation[]>([])
  const runningConvIdRef = useRef<string | null>(null)
  const activeProjectRef = useRef<Project | null>(null)
  const pendingChangesRef = useRef<PendingChange[]>([])

  useEffect(() => {
    conversationsRef.current = conversations
  }, [conversations])
  useEffect(() => {
    runningConvIdRef.current = runningConvId
  }, [runningConvId])

  const activeConversation = conversations.find((c) => c.id === activeConversationId) ?? null
  const activeProject =
    projects.find((p) => p.id === activeProjectId) ??
    projects.find((p) => p.id === activeConversation?.projectId) ??
    null

  useEffect(() => {
    activeProjectRef.current = activeProject
  }, [activeProject])

  const busy = runningConvId !== null
  const isRunning = activeConversation !== null && runningConvId === activeConversation.id
  const hasUserMessage = activeConversation
    ? activeConversation.items.some((i) => i.kind === 'user')
    : false
  const mode: AgentMode = activeConversation ? activeConversation.mode : draftMode
  const permissionMode: PermissionMode =
    activeConversation?.permissionMode ?? draftPermissionMode

  // Global shortcuts: Ctrl/Cmd+B sidebar, Ctrl/Cmd+Shift+B side panel.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const mod = e.ctrlKey || e.metaKey
      if (!mod || e.altKey) return
      if (e.key.toLowerCase() === 'b') {
        e.preventDefault()
        if (e.shiftKey) {
          setPanelOpen((v) => !v)
        } else {
          setSidebarOpen((v) => !v)
        }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // Below 1100px the side panel is hidden until toggled, then overlays from the right.
  useEffect(() => {
    const onResize = (): void => {
      const isNarrow = window.innerWidth < 1100
      setNarrow(isNarrow)
      if (isNarrow && !prevNarrow.current) {
        setPanelOpen(false)
      }
      prevNarrow.current = isNarrow
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  // Load persisted history and settings on startup.
  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const [history, settingsView] = await Promise.all([
          window.api.loadHistory(),
          window.api.getSettings()
        ])
        if (cancelled) return
        setProjects(history.projects)
        setConversations(history.conversations)
        setSettings(settingsView)
        if (history.projects.length > 0) {
          setActiveProjectId(history.projects[0].id)
        }
        if (history.conversations.length > 0) {
          const latest = [...history.conversations].sort((a, b) => b.updatedAt - a.updatedAt)[0]
          setActiveConversationId(latest.id)
          setActiveProjectId(latest.projectId)
        }
      } catch (err) {
        console.error('Failed to load startup state:', err)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  const activeConversationRef = useRef<Conversation | null>(null)
  useEffect(() => {
    activeConversationRef.current = activeConversation
  }, [activeConversation])

  const updateQuest = useCallback((convId: string, quest: QuestState): void => {
    setConversations((prev) => {
      const next = prev.map((c) =>
        c.id === convId ? { ...c, quest, updatedAt: Date.now() } : c
      )
      const updated = next.find((c) => c.id === convId)
      if (updated) void window.api.saveConversation(updated)
      return next
    })
  }, [])

  // Subscribe to main-process agent events.
  useEffect(() => {
    const unsubscribe = window.api.onAgentEvent((event) => {
      const convId = event.conversationId
      const conv = conversationsRef.current.find((c) => c.id === convId)
      if (conv) {
        const updated = applyEventToConversation(conv, event, pendingChangesRef.current)
        pendingChangesRef.current = updated.pendingChanges
        const next = conversationsRef.current.map((c) => (c.id === convId ? updated.conv : c))
        conversationsRef.current = next
        setConversations(next)
        setPendingChanges(updated.pendingChanges)
        void window.api.saveConversation(updated.conv)
      }

      if (event.type === 'approval_request' && event.change) {
        setPanelOpen(true)
        setPanelTab('review')
      }
      if (event.type === 'approval_request') {
        // Mark conversation as waiting approval.
        if (runningConvIdRef.current === convId) {
          setConversations((prev) => {
            const next = prev.map((c) =>
              c.id === convId ? { ...c, status: 'waiting_approval' as const } : c
            )
            conversationsRef.current = next
            return next
          })
        }
      }
      if (event.type === 'run_end') {
        if (runningConvIdRef.current === convId) {
          runningConvIdRef.current = null
          setRunningConvId(null)
        }
        const latest = conversationsRef.current.find((c) => c.id === convId)
        if (latest) void window.api.saveConversation(latest)
      }
    })
    return unsubscribe
  }, [])

  // When idle, opening a conversation switches to its project folder.
  useEffect(() => {
    if (busy || !activeConversation) return
    setActiveProjectId(activeConversation.projectId)
    const proj = projects.find((p) => p.id === activeConversation.projectId)
    if (proj) {
      void window.api.setActiveProject(proj.path)
    }
  }, [activeConversation?.id, activeConversation?.projectId, busy, projects])

  const openFolder = useCallback(async (): Promise<void> => {
    if (runningConvIdRef.current) return
    try {
      const path = await window.api.openFolderDialog()
      if (!path) return
      const existing = projects.find((p) => p.path === path)
      if (existing) {
        setActiveProjectId(existing.id)
        await window.api.setActiveProject(path)
        return
      }
      const project: Project = {
        id: uid(),
        path,
        name: projectNameFromPath(path),
        collapsed: false
      }
      setProjects((prev) => [...prev, project])
      setActiveProjectId(project.id)
      await window.api.saveProject(project)
      await window.api.setActiveProject(path)
    } catch (err) {
      console.error('Failed to open folder:', err)
    }
  }, [projects])

  const toggleProject = useCallback(
    (id: string): void => {
      setProjects((prev) => {
        const next = prev.map((p) => (p.id === id ? { ...p, collapsed: !p.collapsed } : p))
        const updated = next.find((p) => p.id === id)
        if (updated) void window.api.saveProject(updated)
        return next
      })
    },
    []
  )

  const newConversation = useCallback(async (): Promise<void> => {
    if (!activeProject || busy) return
    const now = Date.now()
    const conv: Conversation = {
      id: uid(),
      projectId: activeProject.id,
      title: '',
      mode: draftMode,
      permissionMode: draftPermissionMode,
      status: 'idle',
      items: [],
      createdAt: now,
      updatedAt: now
    }
    setConversations((prev) => [...prev, conv])
    setActiveConversationId(conv.id)
    await window.api.saveConversation(conv)
    await window.api.setActiveProject(activeProject.path)
  }, [activeProject, busy])

  const selectConversation = useCallback(
    (id: string): void => {
      setActiveConversationId(id)
    },
    []
  )

  const changeMode = useCallback(
    (next: AgentMode): void => {
      if (activeConversation) {
        if (activeConversation.items.length > 0) return
        setConversations((prev) => {
          const updated = prev.map((c) => (c.id === activeConversation.id ? { ...c, mode: next } : c))
          const found = updated.find((c) => c.id === activeConversation.id)
          if (found) void window.api.saveConversation(found)
          return updated
        })
      } else {
        setDraftMode(next)
      }
    },
    [activeConversation]
  )

  const changePermissionMode = useCallback(
    (next: PermissionMode): void => {
      setDraftPermissionMode(next)
      if (activeConversation) {
        setConversations((prev) => {
          const updated = prev.map((c) =>
            c.id === activeConversation.id ? { ...c, permissionMode: next } : c
          )
          const found = updated.find((c) => c.id === activeConversation.id)
          if (found) void window.api.saveConversation(found)
          return updated
        })
      }
    },
    [activeConversation]
  )

  const send = useCallback(
    async (text: string): Promise<void> => {
      if (runningConvIdRef.current || !activeProject) return
      const now = Date.now()
      const userItem = { id: uid(), kind: 'user' as const, text }
      const chosenMode: AgentMode = activeConversation ? activeConversation.mode : draftMode
      const chosenPermissionMode: PermissionMode =
        activeConversation?.permissionMode ?? draftPermissionMode
      let conv: Conversation
      if (!activeConversation) {
        conv = {
          id: uid(),
          projectId: activeProject.id,
          title: titleFromText(text),
          mode: chosenMode,
          permissionMode: chosenPermissionMode,
          status: 'idle',
          items: [userItem],
          createdAt: now,
          updatedAt: now
        }
        setConversations((prev) => [...prev, conv])
        setActiveConversationId(conv.id)
      } else {
        const isFirst = activeConversation.items.length === 0
        conv = {
          ...activeConversation,
          title: isFirst ? titleFromText(text) : activeConversation.title,
          items: [...activeConversation.items, userItem],
          updatedAt: now
        }
        setConversations((prev) => prev.map((c) => (c.id === conv.id ? conv : c)))
      }
      await window.api.saveConversation(conv)

      const runItems =
        conv.mode === 'quest'
          ? [...(conv.items ?? [userItem])]
          : conv.items

      const runInput: RunInput = {
        kind: conv.mode === 'quest' ? 'quest-spec' : 'agent',
        conversationId: conv.id,
        projectPath: activeProject.path,
        items: runItems,
        mode: conv.mode,
        permissionMode: chosenPermissionMode,
        ...(conv.mode === 'quest' ? { goal: text } : {})
      }

      if (conv.mode === 'quest') {
        const questState: QuestState = {
          status: 'draft',
          goal: text,
          spec: ''
        }
        setConversations((prev) =>
          prev.map((c) => (c.id === conv.id ? { ...c, quest: questState, status: 'running' } : c))
        )
      }

      runningConvIdRef.current = conv.id
      setRunningConvId(conv.id)
      const result = await window.api.startRun(runInput)
      if (!result.ok && result.error) {
        setConversations((prev) => {
          const next = prev.map((c) =>
            c.id === conv.id
              ? {
                  ...c,
                  status: 'failed' as const,
                  items: [
                    ...c.items,
                    {
                      id: uid(),
                      kind: 'notice' as const,
                      level: 'error' as const,
                      text: result.error ?? 'Failed to start run.'
                    }
                  ],
                  updatedAt: Date.now()
                }
              : c
          )
          const updated = next.find((c) => c.id === conv.id)
          if (updated) void window.api.saveConversation(updated)
          return next
        })
        runningConvIdRef.current = null
        setRunningConvId(null)
      }
    },
    [activeConversation, activeProject, draftMode, draftPermissionMode]
  )

  const approveQuestSpec = useCallback(
    async (spec: string): Promise<void> => {
      if (!activeConversation || !activeProject || runningConvIdRef.current) return
      const goal = activeConversation.quest?.goal ?? activeConversation.title
      setConversations((prev) =>
        prev.map((c) =>
          c.id === activeConversation.id && c.quest
            ? { ...c, quest: { ...c.quest, spec } }
            : c
        )
      )
      runningConvIdRef.current = activeConversation.id
      setRunningConvId(activeConversation.id)
      const res = await window.api.approveQuestSpec(
        activeConversation.id,
        activeProject.path,
        goal,
        spec,
        activeConversation.permissionMode ?? draftPermissionMode
      )
      if (!res.ok && res.error) {
        setConversations((prev) =>
          prev.map((c) =>
            c.id === activeConversation.id
              ? {
                  ...c,
                  status: 'failed',
                  items: [
                    ...c.items,
                    {
                      id: uid(),
                      kind: 'notice',
                      level: 'error',
                      text: res.error ?? 'Quest failed.'
                    }
                  ],
                  updatedAt: Date.now()
                }
              : c
          )
        )
        runningConvIdRef.current = null
        setRunningConvId(null)
      }
    },
    [activeConversation, activeProject, draftPermissionMode]
  )

  const applyQuest = useCallback(async (): Promise<void> => {
    if (!activeConversation || !activeProject || !activeConversation.quest) return
    const res = await window.api.applyQuest(
      activeConversation.id,
      activeProject.path,
      activeConversation.quest
    )
    if (!res.ok) {
      updateQuest(activeConversation.id, {
        ...activeConversation.quest,
        error: res.error ?? 'Apply failed'
      })
      return
    }
    updateQuest(activeConversation.id, { ...activeConversation.quest, status: 'applied', error: undefined })
    setConfirmNotice('Quest changes applied to the workspace.')
    setPanelOpen(true)
    setPanelTab('files')
  }, [activeConversation, activeProject, updateQuest])

  const discardQuest = useCallback(async (): Promise<void> => {
    if (!activeConversation || !activeProject || !activeConversation.quest) return
    await window.api.discardQuest(
      activeConversation.id,
      activeProject.path,
      activeConversation.quest
    )
    updateQuest(activeConversation.id, {
      ...activeConversation.quest,
      status: 'discarded',
      diff: undefined,
      changedFiles: undefined
    })
  }, [activeConversation, activeProject, updateQuest])

  const stop = useCallback(async (): Promise<void> => {
    const convId = runningConvIdRef.current
    if (!convId) return
    await window.api.stopRun(convId)
  }, [])

  const respondApproval = useCallback(
    async (requestId: string, approved: boolean): Promise<void> => {
      await window.api.respondApproval(requestId, approved)
    },
    []
  )

  const toggleSidebar = useCallback((): void => setSidebarOpen((v) => !v), [])
  const togglePanel = useCallback((): void => setPanelOpen((v) => !v), [])
  const openSettings = useCallback((): void => setSettingsOpen(true), [])

  return (
    <div className="app">
      {sidebarOpen && (
        <Sidebar
          projects={projects}
          conversations={conversations}
          activeConversationId={activeConversationId}
          busy={busy}
          onNewConversation={newConversation}
          onOpenFolder={openFolder}
          onSelectConversation={selectConversation}
          onToggleProject={toggleProject}
          onOpenSettings={openSettings}
        />
      )}

      <main className="main">
        <ConversationView
          conversation={activeConversation}
          project={activeProject}
          panelOpen={panelOpen}
          onToggleSidebar={toggleSidebar}
          onTogglePanel={togglePanel}
          onRespondApproval={respondApproval}
        />
        <Composer
          mode={mode}
          modeLocked={hasUserMessage}
          permissionMode={permissionMode}
          model={settings.model}
          running={isRunning}
          busy={busy}
          disabled={!activeProject}
          onModeChange={changeMode}
          onPermissionModeChange={changePermissionMode}
          onSend={(text) => {
            void send(text)
          }}
          onStop={() => {
            void stop()
          }}
        />
      </main>

      {panelOpen && (
        <SidePanel
          tab={panelTab}
          conversation={activeConversation}
          project={activeProject}
          pendingChanges={pendingChanges}
          overlay={narrow}
          onTabChange={setPanelTab}
          onRespondApproval={respondApproval}
          onApproveQuestSpec={(spec) => {
            void approveQuestSpec(spec)
          }}
          onApplyQuest={() => {
            void applyQuest()
          }}
          onDiscardQuest={() => {
            void discardQuest()
          }}
        />
      )}

      {settingsOpen && (
        <Settings
          settings={settings}
          onSaved={setSettings}
          onClose={() => setSettingsOpen(false)}
        />
      )}

      {confirmNotice && (
        <div className="toast" role="status">
          <span>{confirmNotice}</span>
          <button
            type="button"
            className="toast-close"
            aria-label="Dismiss"
            onClick={() => setConfirmNotice(null)}
          >
            ×
          </button>
        </div>
      )}
    </div>
  )
}

export default App
