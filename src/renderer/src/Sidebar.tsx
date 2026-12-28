import type { JSX } from 'react'
import type { Conversation, Project } from '../../shared/types'
import {
  ChevronDownIcon,
  ChevronRightIcon,
  FolderIcon,
  FolderPlusIcon,
  LogoMark,
  PlusIcon,
  SettingsIcon
} from './icons'

interface SidebarProps {
  projects: Project[]
  conversations: Conversation[]
  activeConversationId: string | null
  busy: boolean
  onNewConversation(): void
  onOpenFolder(): void
  onSelectConversation(id: string): void
  onToggleProject(id: string): void
  onOpenSettings(): void
}

function statusClass(status: Conversation['status']): string {
  switch (status) {
    case 'running':
      return 'dot dot-running'
    case 'waiting_approval':
      return 'dot dot-warning'
    case 'done':
      return 'dot dot-success'
    case 'failed':
      return 'dot dot-danger'
    default:
      return 'dot'
  }
}

function Sidebar({
  projects,
  conversations,
  activeConversationId,
  busy,
  onNewConversation,
  onOpenFolder,
  onSelectConversation,
  onToggleProject,
  onOpenSettings
}: SidebarProps): JSX.Element {
  return (
    <aside className="sidebar">
      <div className="sidebar-brand">
        <LogoMark size={24} />
        <span className="wordmark">HyperSpeed</span>
      </div>

      <button type="button" className="btn-new" onClick={onNewConversation} disabled={busy}>
        <PlusIcon width={15} height={15} />
        <span>New Conversation</span>
      </button>

      <div className="sidebar-section">
        <div className="section-head">
          <span className="section-label">Projects</span>
          <button
            type="button"
            className="btn-ghost btn-small"
            onClick={onOpenFolder}
            disabled={busy}
            title="Open Folder"
          >
            <FolderPlusIcon width={14} height={14} />
            <span>Open Folder</span>
          </button>
        </div>

        <div className="project-list">
          {projects.length === 0 && <div className="sidebar-empty">No folders opened yet.</div>}
          {projects.map((project) => {
            const convs = conversations
              .filter((c) => c.projectId === project.id)
              .sort((a, b) => b.createdAt - a.createdAt)
            return (
              <div className="project" key={project.id}>
                <button
                  type="button"
                  className="project-row"
                  onClick={() => onToggleProject(project.id)}
                  title={project.path}
                >
                  {project.collapsed ? (
                    <ChevronRightIcon width={13} height={13} className="muted-icon" />
                  ) : (
                    <ChevronDownIcon width={13} height={13} className="muted-icon" />
                  )}
                  <FolderIcon width={15} height={15} className="muted-icon" />
                  <span className="project-name">{project.name}</span>
                </button>
                {!project.collapsed && (
                  <div className="conv-list">
                    {convs.length === 0 && <div className="conv-none">No conversations</div>}
                    {convs.map((conv) => (
                      <button
                        type="button"
                        key={conv.id}
                        className={
                          'conv-row' + (conv.id === activeConversationId ? ' conv-row-active' : '')
                        }
                        onClick={() => onSelectConversation(conv.id)}
                        title={conv.title || 'New conversation'}
                      >
                        <span className={statusClass(conv.status)} />
                        <span className="conv-title">{conv.title || 'New conversation'}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </div>

      <div className="sidebar-bottom">
        <button type="button" className="btn-ghost sidebar-settings" onClick={onOpenSettings}>
          <SettingsIcon width={15} height={15} />
          <span>Settings</span>
        </button>
      </div>
    </aside>
  )
}

export default Sidebar
