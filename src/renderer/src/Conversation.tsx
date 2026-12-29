import { useEffect, useRef, useState, type JSX } from 'react'
import type {
  ApprovalItem,
  Conversation as ConversationType,
  ConversationItem,
  Project,
  SubagentItem,
  ToolItem
} from '../../shared/types'
import { PanelIcon, SidebarIcon } from './icons'

interface ConversationProps {
  conversation: ConversationType | null
  project: Project | null
  panelOpen: boolean
  onToggleSidebar(): void
  onTogglePanel(): void
  onRespondApproval(requestId: string, approved: boolean): void
}

function ToolCard({ item }: { item: ToolItem }): JSX.Element {
  const [open, setOpen] = useState(false)
  const mainArg =
    typeof item.args.path === 'string'
      ? item.args.path
      : typeof item.args.query === 'string'
        ? item.args.query
        : typeof item.args.command === 'string'
          ? item.args.command
          : typeof item.args.task === 'string'
            ? item.args.task
            : ''
  return (
    <div className={'tool-card tool-' + item.status}>
      <button
        type="button"
        className="tool-card-head"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
      >
        <span className="tool-chevron">{open ? '▾' : '▸'}</span>
        <span className="tool-name">{item.name}</span>
        <span className="tool-arg">{mainArg}</span>
        <span className={'tool-status tool-status-' + item.status}>{item.status.replace('_', ' ')}</span>
      </button>
      {open && (
        <div className="tool-card-body">
          {Object.keys(item.args).length > 0 && (
            <pre className="tool-pre">{JSON.stringify(item.args, null, 2)}</pre>
          )}
          {item.result !== undefined && (
            <pre className="tool-pre tool-result">{item.result}</pre>
          )}
        </div>
      )}
    </div>
  )
}

function SubagentCard({ item }: { item: SubagentItem }): JSX.Element {
  const [open, setOpen] = useState(false)
  return (
    <div className={'subagent-card subagent-' + item.status}>
      <button
        type="button"
        className="subagent-head"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
      >
        <span className="tool-chevron">{open ? '▾' : '▸'}</span>
        <span className="subagent-label">Subagent</span>
        <span className="subagent-task">{item.task}</span>
        <span className={'tool-status tool-status-' + item.status}>
          {item.status} ({item.actions} actions)
        </span>
      </button>
      {open && item.answer && (
        <div className="subagent-body">
          <pre className="tool-pre">{item.answer}</pre>
        </div>
      )}
    </div>
  )
}

function ApprovalCard({
  item,
  onRespondApproval
}: {
  item: ApprovalItem
  onRespondApproval(requestId: string, approved: boolean): void
}): JSX.Element {
  const [handled, setHandled] = useState(false)
  const pending = item.status === 'pending' && !handled
  return (
    <div className={'approval-card approval-' + item.status}>
      <div className="approval-meta">
        <span className="approval-tool">{item.tool}</span>
        <span className="approval-title">{item.title}</span>
      </div>
      {item.detail && <pre className="approval-detail">{item.detail}</pre>}
      {pending ? (
        <div className="approval-actions">
          <button
            type="button"
            className="btn-primary btn-small"
            onClick={() => {
              setHandled(true)
              onRespondApproval(item.requestId, true)
            }}
          >
            Approve
          </button>
          <button
            type="button"
            className="btn-secondary btn-small"
            onClick={() => {
              setHandled(true)
              onRespondApproval(item.requestId, false)
            }}
          >
            Reject
          </button>
        </div>
      ) : (
        <div className={'approval-state approval-state-' + item.status}>
          {item.status === 'approved' ? 'Approved' : item.status === 'rejected' ? 'Rejected' : 'Submitted'}
        </div>
      )}
    </div>
  )
}

function isCollapsiblePair(a: ConversationItem, b: ConversationItem): boolean {
  return (
    (a.kind === 'tool' || a.kind === 'subagent') &&
    (b.kind === 'tool' || b.kind === 'subagent')
  )
}

function renderItems(
  items: ConversationItem[],
  onRespondApproval: (requestId: string, approved: boolean) => void
): JSX.Element[] {
  const out: JSX.Element[] = []
  let i = 0
  while (i < items.length) {
    const item = items[i]
    if (item.kind === 'tool') {
      let j = i + 1
      while (j < items.length && isCollapsiblePair(item, items[j])) j++
      const run = items.slice(i, j)
      if (run.length >= 3) {
        out.push(
          <CollapsedActions
            key={`batch-${item.id}`}
            items={run}
            onRespondApproval={onRespondApproval}
          />
        )
        i = j
        continue
      }
    }
    const rendered = renderItem(item, onRespondApproval)
    if (rendered) out.push(rendered)
    i++
  }
  return out
}

function CollapsedActions({
  items,
  onRespondApproval
}: {
  items: ConversationItem[]
  onRespondApproval(requestId: string, approved: boolean): void
}): JSX.Element {
  const [open, setOpen] = useState(false)
  return (
    <div className="actions-group">
      <button
        type="button"
        className="actions-toggle"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
      >
        {open ? '▾' : '▸'} {items.length} actions
      </button>
      {open && <div className="actions-list">{items.map((it) => renderItem(it, onRespondApproval))}</div>}
    </div>
  )
}

function renderItem(
  item: ConversationItem,
  onRespondApproval: (requestId: string, approved: boolean) => void
): JSX.Element | null {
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
          {item.streaming && <span className="stream-cursor">▍</span>}
        </div>
      )
    case 'tool':
      return <ToolCard key={item.id} item={item} />
    case 'subagent':
      return <SubagentCard key={item.id} item={item} />
    case 'approval':
      return (
        <ApprovalCard key={item.id} item={item} onRespondApproval={onRespondApproval} />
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
  onTogglePanel,
  onRespondApproval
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
          <div className="conv-column">{renderItems(items, onRespondApproval)}</div>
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
