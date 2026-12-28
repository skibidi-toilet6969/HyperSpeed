import type { JSX } from 'react'
import type { Conversation, PendingChange } from '../../shared/types'

interface ReviewTabProps {
  conversation: Conversation | null
  pendingChanges: PendingChange[]
}

function ReviewTab({ conversation, pendingChanges }: ReviewTabProps): JSX.Element {
  if (!conversation || pendingChanges.length === 0) {
    return (
      <div className="panel-empty">
        <p>No changes to review.</p>
        <p className="panel-empty-sub">
          File changes that need approval and quest diffs appear here.
        </p>
      </div>
    )
  }

  return (
    <div className="panel-empty">
      <p>No changes to review.</p>
      <p className="panel-empty-sub">
        File changes that need approval and quest diffs appear here.
      </p>
    </div>
  )
}

export default ReviewTab
