import type { JSX } from 'react'
import type { Conversation, PanelTab, PendingChange, Project } from '../../shared/types'
import OverviewTab from './OverviewTab'
import ReviewTab from './ReviewTab'
import FilesTab from './FilesTab'
import WikiTab from './WikiTab'

const TABS: { id: PanelTab; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'review', label: 'Review' },
  { id: 'files', label: 'Files' },
  { id: 'wiki', label: 'Wiki' }
]

interface SidePanelProps {
  tab: PanelTab
  conversation: Conversation | null
  project: Project | null
  pendingChanges: PendingChange[]
  overlay: boolean
  onTabChange(tab: PanelTab): void
  onRespondApproval(requestId: string, approved: boolean): void
  onApproveQuestSpec(spec: string): void
  onApplyQuest(): void
  onDiscardQuest(): void
}

function SidePanel({
  tab,
  conversation,
  project,
  pendingChanges,
  overlay,
  onTabChange,
  onRespondApproval,
  onApproveQuestSpec,
  onApplyQuest,
  onDiscardQuest
}: SidePanelProps): JSX.Element {
  const busy = conversation?.status === 'running' || conversation?.status === 'waiting_approval'

  return (
    <aside className={'panel' + (overlay ? ' panel-overlay' : '')}>
      <div className="panel-tabs" role="tablist">
        {TABS.map((t) => (
          <button
            type="button"
            key={t.id}
            role="tab"
            aria-selected={tab === t.id}
            className={'panel-tab' + (tab === t.id ? ' panel-tab-active' : '')}
            onClick={() => onTabChange(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div className="panel-body">
        {tab === 'overview' && (
          <OverviewTab
            conversation={conversation}
            busy={busy}
            onApproveQuestSpec={onApproveQuestSpec}
          />
        )}
        {tab === 'review' && (
          <ReviewTab
            conversation={conversation}
            pendingChanges={pendingChanges}
            busy={busy}
            onRespondApproval={onRespondApproval}
            onApplyQuest={onApplyQuest}
            onDiscardQuest={onDiscardQuest}
          />
        )}
        {tab === 'files' && <FilesTab project={project} />}
        {tab === 'wiki' && <WikiTab project={project} />}
      </div>
    </aside>
  )
}

export default SidePanel
