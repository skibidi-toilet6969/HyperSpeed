import type { JSX } from 'react'
import type { Conversation } from '../../shared/types'

interface OverviewTabProps {
  conversation: Conversation | null
}

function OverviewTab({ conversation }: OverviewTabProps): JSX.Element {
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

  return (
    <div className="panel-empty">
      <p>No quest or changes yet.</p>
      <p className="panel-empty-sub">
        Quest specs, changed files, and subagents for this conversation appear here.
      </p>
    </div>
  )
}

export default OverviewTab
