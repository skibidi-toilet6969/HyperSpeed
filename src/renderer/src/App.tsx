import { useCallback, useEffect, useRef, useState, type JSX } from 'react'
import type {
  AgentMode,
  Conversation,
  PanelTab,
  Project,
  SettingsView
} from '../../shared/types'
import { DEFAULT_BASE_URL, DEFAULT_MODEL } from '../../shared/types'
import Sidebar from './Sidebar'
import ConversationView from './Conversation'
import Composer from './Composer'
import SidePanel from './SidePanel'

export function uid(): string {
  return typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2) + Date.now().toString(36)
}

export function titleFromText(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  return clean.slice(0, 40)
}

function App(): JSX.Element {
  const [projects, setProjects] = useState<Project[]>([])
  const [conversations, setConversations] = useState<Conversation[]>([])
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null)
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [panelOpen, setPanelOpen] = useState(false)
  const [panelTab, setPanelTab] = useState<PanelTab>('overview')
  const [narrow, setNarrow] = useState(() => window.innerWidth < 1100)
  const runningConvId: string | null = null
  const [draftMode, setDraftMode] = useState<AgentMode>('agent')
  const [settings] = useState<SettingsView>({
    baseUrl: DEFAULT_BASE_URL,
    model: DEFAULT_MODEL,
    hasApiKey: false,
    keyStorage: 'none'
  })

  const prevNarrow = useRef(window.innerWidth < 1100)

  const activeConversation = conversations.find((c) => c.id === activeConversationId) ?? null
  const activeProject =
    projects.find((p) => p.id === activeConversation?.projectId) ?? null

  const busy = runningConvId !== null
  const isRunning = activeConversation !== null && runningConvId === activeConversation.id
  const hasUserMessage = activeConversation
    ? activeConversation.items.some((i) => i.kind === 'user')
    : false
  const mode: AgentMode = activeConversation && activeConversation.items.length > 0
    ? activeConversation.mode
    : activeConversation
      ? activeConversation.mode
      : draftMode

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

  const openFolder = useCallback((): void => {
    // Wired in Phase 2.
  }, [])

  const toggleProject = useCallback((id: string): void => {
    setProjects((prev) =>
      prev.map((p) => (p.id === id ? { ...p, collapsed: !p.collapsed } : p))
    )
  }, [])

  const newConversation = useCallback((): void => {
    if (!activeProject || busy) return
    const now = Date.now()
    const conv: Conversation = {
      id: uid(),
      projectId: activeProject.id,
      title: '',
      mode: draftMode,
      status: 'idle',
      items: [],
      createdAt: now,
      updatedAt: now
    }
    setConversations((prev) => [...prev, conv])
    setActiveConversationId(conv.id)
  }, [activeProject, busy, draftMode])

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
        setConversations((prev) =>
          prev.map((c) => (c.id === activeConversation.id ? { ...c, mode: next } : c))
        )
      } else {
        setDraftMode(next)
      }
    },
    [activeConversation]
  )

  const send = useCallback(
    (text: string): void => {
      if (busy || !activeProject) return
      const now = Date.now()
      if (!activeConversation) {
        const conv: Conversation = {
          id: uid(),
          projectId: activeProject.id,
          title: titleFromText(text),
          mode: draftMode,
          status: 'idle',
          items: [{ id: uid(), kind: 'user', text }],
          createdAt: now,
          updatedAt: now
        }
        setConversations((prev) => [...prev, conv])
        setActiveConversationId(conv.id)
        return
      }
      const convId = activeConversation.id
      const isFirst = activeConversation.items.length === 0
      setConversations((prev) =>
        prev.map((c) =>
          c.id === convId
            ? {
                ...c,
                title: isFirst ? titleFromText(text) : c.title,
                items: [...c.items, { id: uid(), kind: 'user', text }],
                updatedAt: now
              }
            : c
        )
      )
    },
    [activeConversation, activeProject, busy, draftMode]
  )

  const stop = useCallback((): void => {
    // Wired in Phase 4.
  }, [])

  const toggleSidebar = useCallback((): void => setSidebarOpen((v) => !v), [])
  const togglePanel = useCallback((): void => setPanelOpen((v) => !v), [])
  const openSettings = useCallback((): void => {
    // Wired in Phase 3.
  }, [])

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
        />
        <Composer
          mode={mode}
          modeLocked={hasUserMessage}
          model={settings.model}
          running={isRunning}
          busy={busy}
          disabled={!activeProject}
          onModeChange={changeMode}
          onSend={send}
          onStop={stop}
        />
      </main>

      {panelOpen && (
        <SidePanel
          tab={panelTab}
          conversation={activeConversation}
          project={activeProject}
          overlay={narrow}
          onTabChange={setPanelTab}
        />
      )}
    </div>
  )
}

export default App
