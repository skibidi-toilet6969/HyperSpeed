import { useEffect, useRef, type JSX } from 'react'
import type { Conversation as ConversationType, ConversationItem, Project } from '../../shared/types'
import { PanelIcon, SidebarIcon } from './icons'

interface ConversationProps {
  conversation: ConversationType | null
  project: Project | null
  panelOpen: boolean
  onToggleSidebar(): void
  onTogglePanel(): void
}

function renderItem(item: ConversationItem): JSX.Element | null {
  switch (item.kind) {
    case 'user':
      return (
        <div className="msg-user" key={item.id}>
          {item.text}
        </div>
      )
    case 'assistant':
      return (
        <div className="msg-assistant" key={item.id}>
          {item.text}
        </div>
      )
    case 'notice':
      return (
        <div className={'notice notice-' + item.level} key={item.id}>
          {item.text}
        </div>
      )
    default:
      return null
  }
}

function Conversation({
  conversation,
  project,
  panelOpen,
  onToggleSidebar,
  onTogglePanel
}: ConversationProps): JSX.Element {
  const scrollRef = useRef<HTMLDivElement>(null)
  const stickRef = useRef(true)
  const items = conversation?.items ?? []
  const hasItems = items.length > 0

  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    if (stickRef.current) {
      el.scrollTop = el.scrollHeight
    }
  }, [items])

  const onScroll = (): void => {
    const el = scrollRef.current
    if (!el) return
    stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80
  }

  const title = conversation?.title || 'New conversation'

  return (
    <div className="conversation">
      <header className="conv-header">
        <button
          type="button"
          className="icon-btn"
          onClick={onToggleSidebar}
          title="Toggle sidebar (Ctrl+B)"
          aria-label="Toggle sidebar"
        >
          <SidebarIcon width={17} height={17} />
        </button>

        {conversation && (
          <div className="conv-breadcrumb">
            <span className="conv-project">{project ? project.name : 'No project'}</span>
            <span className="crumb-sep">/</span>
            <span className="conv-heading">{title}</span>
          </div>
        )}

        <div className="header-spacer" />

        <button
          type="button"
          className={'icon-btn' + (panelOpen ? ' icon-btn-on' : '')}
          onClick={onTogglePanel}
          title="Toggle side panel (Ctrl+Shift+B)"
          aria-label="Toggle side panel"
        >
          <PanelIcon width={17} height={17} />
        </button>
      </header>

      {hasItems ? (
        <div className="conv-scroll" ref={scrollRef} onScroll={onScroll}>
          <div className="conv-column">
            {items.map((item) => renderItem(item))}
          </div>
        </div>
      ) : (
        <div className="conv-empty">
          <h1>What should we build?</h1>
        </div>
      )}
    </div>
  )
}

export default Conversation
