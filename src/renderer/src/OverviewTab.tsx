import { useEffect, useState, type JSX } from 'react'
import type { Conversation } from '../../shared/types'

interface OverviewTabProps {
  conversation: Conversation | null
  busy: boolean
  onApproveQuestSpec(spec: string): void
}

function OverviewTab({
  conversation,
  busy,
  onApproveQuestSpec
}: OverviewTabProps): JSX.Element {
  const quest = conversation?.quest ?? null
  const [draftSpec, setDraftSpec] = useState(quest?.spec ?? '')

  useEffect(() => {
    setDraftSpec(quest?.spec ?? '')
  }, [conversation?.id, quest?.spec])

  if (!conversation) {
    return (
      <div className="panel-empty">
        <p>Nothing to overview yet.</p>
        <p className="panel-empty-sub">
          Quest specs, changed files, and subagents for the current conversation appear here.
        </p>
      </div>
    )
  }

  const changedFiles = conversation.items.filter(
    (i) => i.kind === 'tool' && (i.name === 'write_file' || i.name === 'edit_file')
  )
  const subagents = conversation.items.filter((i) => i.kind === 'subagent')

  if (!quest && changedFiles.length === 0 && subagents.length === 0) {
    return (
      <div className="panel-empty">
        <p>No quest or changes yet.</p>
        <p className="panel-empty-sub">
          Quest specs, changed files, and subagents for this conversation appear here.
        </p>
      </div>
    )
  }

  const canEditSpec = quest && (quest.status === 'spec_ready' || quest.status === 'draft')

  return (
    <div className="overview-tab">
      {quest && (
        <div className="overview-section overview-quest">
          <div className="overview-quest-head">
            <div className="review-section-title">Quest spec</div>
            <span className={'quest-status quest-status-' + quest.status}>
              {quest.status.replace('_', ' ')}
            </span>
          </div>
          <div className="overview-quest-goal">Goal: {quest.goal}</div>
          {canEditSpec ? (
            <>
              <textarea
                className="quest-spec-editor"
                value={draftSpec}
                onChange={(e) => setDraftSpec(e.target.value)}
                rows={12}
                spellCheck={false}
              />
              <div className="approval-actions">
                <button
                  type="button"
                  className="btn-primary btn-small"
                  disabled={busy || !draftSpec.trim()}
                  onClick={() => onApproveQuestSpec(draftSpec)}
                >
                  Approve
                </button>
              </div>
            </>
          ) : (
            <pre className="quest-spec-view">{quest.spec}</pre>
          )}
          {quest.error && <div className="quest-error">{quest.error}</div>}
        </div>
      )}

      {changedFiles.length > 0 && (
        <div className="overview-section">
          <div className="review-section-title">Changed files</div>
          {changedFiles.map((item) => (
            <div key={item.id} className="overview-row">
              <span>{item.kind === 'tool' ? String(item.args.path ?? '') : ''}</span>
              <span className={'tool-status tool-status-' + (item.kind === 'tool' ? item.status : '')}>
                {item.kind === 'tool' ? item.name : ''}
              </span>
            </div>
          ))}
        </div>
      )}

      {subagents.length > 0 && (
        <div className="overview-section">
          <div className="review-section-title">Subagents</div>
          {subagents.map((item) => (
            <div key={item.id} className="overview-row">
              <span>{item.kind === 'subagent' ? item.task : ''}</span>
              <span className={'tool-status tool-status-' + (item.kind === 'subagent' ? item.status : '')}>
                {item.kind === 'subagent' ? item.status : ''}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

export default OverviewTab
