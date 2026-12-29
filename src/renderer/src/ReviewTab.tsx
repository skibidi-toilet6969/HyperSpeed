import { useEffect, useState, type JSX } from 'react'
import type { Conversation, PendingChange, ToolItem } from '../../shared/types'
import DiffEditor from './DiffEditor'

interface ReviewTabProps {
  conversation: Conversation | null
  pendingChanges: PendingChange[]
  busy: boolean
  onRespondApproval(requestId: string, approved: boolean): void
  onApplyQuest(): void
  onDiscardQuest(): void
}

interface DiffFile {
  path: string
  additions: number
  deletions: number
  original: string
  modified: string
}

function splitDiff(diff: string): { path: string; additions: number; deletions: number; original: string; modified: string }[] {
  const files: { path: string; additions: number; deletions: number; original: string; modified: string }[] = []
  const sections = diff.split(/^diff --git /m).filter(Boolean)
  for (const sec of sections) {
    const lines = sec.split(/\r?\n/)
    const header = lines[0] ?? ''
    const match = header.match(/a\/(.+?) b\/(.+)$/)
    const path = (match?.[2] ?? match?.[1] ?? header).trim()
    const originalLines: string[] = []
    const modifiedLines: string[] = []
    let additions = 0
    let deletions = 0
    let inHunk = false
    for (const line of lines) {
      if (line.startsWith('@@')) {
        inHunk = true
        continue
      }
      if (!inHunk) continue
      if (line.startsWith('+') && !line.startsWith('+++')) {
        additions++
        modifiedLines.push(line.slice(1))
      } else if (line.startsWith('-') && !line.startsWith('---')) {
        deletions++
        originalLines.push(line.slice(1))
      } else if (line.startsWith(' ')) {
        originalLines.push(line.slice(1))
        modifiedLines.push(line.slice(1))
      }
    }
    files.push({
      path,
      additions,
      deletions,
      original: originalLines.join('\n'),
      modified: modifiedLines.join('\n')
    })
  }
  return files
}

function ReviewTab({
  conversation,
  pendingChanges,
  busy,
  onRespondApproval,
  onApplyQuest,
  onDiscardQuest
}: ReviewTabProps): JSX.Element {
  const [selectedPath, setSelectedPath] = useState<string | null>(null)
  const quest = conversation?.quest ?? null
  const isQuestReview = quest?.status === 'review' && !!quest.diff

  const questFiles: DiffFile[] = isQuestReview && quest.diff ? splitDiff(quest.diff) : []

  useEffect(() => {
    if (!isQuestReview) {
      if (pendingChanges.length === 0) {
        setSelectedPath(null)
        return
      }
      if (!selectedPath || !pendingChanges.some((c) => c.path === selectedPath)) {
        setSelectedPath(pendingChanges[pendingChanges.length - 1].path)
      }
      return
    }
    if (questFiles.length === 0) {
      setSelectedPath(null)
      return
    }
    if (!selectedPath || !questFiles.some((f) => f.path === selectedPath)) {
      setSelectedPath(questFiles[0].path)
    }
  }, [isQuestReview, pendingChanges, questFiles.length, selectedPath])

  if (!conversation) {
    return (
      <div className="panel-empty">
        <p>No changes to review.</p>
        <p className="panel-empty-sub">
          File changes that need approval and quest diffs appear here.
        </p>
      </div>
    )
  }

  if (!isQuestReview) {
    if (pendingChanges.length === 0) {
      return (
        <div className="panel-empty">
          <p>No changes to review.</p>
          <p className="panel-empty-sub">
            File changes that need approval and quest diffs appear here.
          </p>
        </div>
      )
    }

    const selected =
      pendingChanges.find((c) => c.path === selectedPath) ?? pendingChanges[pendingChanges.length - 1]
    const approvalItem = conversation.items.find(
      (i): i is Extract<typeof i, { kind: 'approval' }> =>
        i.kind === 'approval' && i.requestId === selected.requestId
    )
    const isPending = approvalItem ? approvalItem.status === 'pending' : false

    const changedRows: ToolItem[] = conversation.items.filter(
      (i): i is ToolItem =>
        i.kind === 'tool' && (i.name === 'write_file' || i.name === 'edit_file') && i.status === 'done'
    )

    return (
      <div className="review-tab">
        <div className="review-files">
          {pendingChanges.map((change) => (
            <button
              key={change.requestId || change.path}
              type="button"
              className={'review-file-row' + (change.path === selected.path ? ' review-file-active' : '')}
              onClick={() => setSelectedPath(change.path)}
              title={change.path}
            >
              <span className="review-file-path">{change.path}</span>
              <span className="review-file-stats">
                <span className="stat-add">+{change.additions}</span>{' '}
                <span className="stat-del">-{change.deletions}</span>
              </span>
            </button>
          ))}
        </div>

        <div className="review-diff-wrap">
          <div className="review-diff-header">
            <span className="review-diff-path">{selected.path}</span>
            {isPending && (
              <div className="approval-actions">
                <button
                  type="button"
                  className="btn-primary btn-small"
                  onClick={() => onRespondApproval(selected.requestId, true)}
                >
                  Approve
                </button>
                <button
                  type="button"
                  className="btn-secondary btn-small"
                  onClick={() => onRespondApproval(selected.requestId, false)}
                >
                  Reject
                </button>
              </div>
            )}
            {!isPending && approvalItem && (
              <span className={'approval-state approval-state-' + approvalItem.status}>
                {approvalItem.status}
              </span>
            )}
          </div>
          <div className="review-diff-host">
            <DiffEditor original={selected.beforeText} modified={selected.afterText} />
          </div>
        </div>

        {changedRows.length > 0 && (
          <div className="review-history">
            <div className="review-section-title">Changed files</div>
            {changedRows.map((t) => (
              <div key={t.id} className="review-changed-row">
                <span>{typeof t.args.path === 'string' ? t.args.path : ''}</span>
                <span className="review-changed-tool">{t.name}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    )
  }

  const selectedQuestFile =
    questFiles.find((f) => f.path === selectedPath) ?? questFiles[0] ?? null

  return (
    <div className="review-tab">
      <div className="review-files">
        {questFiles.map((file) => (
          <button
            key={file.path}
            type="button"
            className={'review-file-row' + (selectedQuestFile && file.path === selectedQuestFile.path ? ' review-file-active' : '')}
            onClick={() => setSelectedPath(file.path)}
            title={file.path}
          >
            <span className="review-file-path">{file.path}</span>
            <span className="review-file-stats">
              <span className="stat-add">+{file.additions}</span>{' '}
              <span className="stat-del">-{file.deletions}</span>
            </span>
          </button>
        ))}
      </div>

      <div className="review-diff-wrap">
        <div className="review-diff-header">
          <span className="review-diff-path">{selectedQuestFile?.path ?? 'Quest diff'}</span>
          <div className="approval-actions">
            <button
              type="button"
              className="btn-primary btn-small"
              disabled={busy}
              onClick={onApplyQuest}
            >
              Apply
            </button>
            <button
              type="button"
              className="btn-secondary btn-small"
              disabled={busy}
              onClick={onDiscardQuest}
            >
              Discard
            </button>
          </div>
        </div>
        <div className="review-diff-host">
          {selectedQuestFile ? (
            <DiffEditor
              original={selectedQuestFile.original ?? ''}
              modified={selectedQuestFile.modified ?? ''}
            />
          ) : (
            <div className="panel-empty">
              <p>No diff content.</p>
            </div>
          )}
        </div>
        {quest.error && <div className="quest-error">{quest.error}</div>}
      </div>
    </div>
  )
}

export default ReviewTab
