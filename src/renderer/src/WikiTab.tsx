import type { JSX } from 'react'
import type { Project } from '../../shared/types'

interface WikiTabProps {
  project: Project | null
}

function WikiTab({ project }: WikiTabProps): JSX.Element {
  if (!project) {
    return (
      <div className="panel-empty">
        <p>No folder open.</p>
        <p className="panel-empty-sub">Open a folder to generate a repository wiki.</p>
      </div>
    )
  }

  return (
    <div className="panel-empty">
      <p>No wiki yet.</p>
      <p className="panel-empty-sub">Generate a wiki to map this repository.</p>
    </div>
  )
}

export default WikiTab
