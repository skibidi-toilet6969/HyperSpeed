import type { JSX } from 'react'
import type { Project } from '../../shared/types'

interface FilesTabProps {
  project: Project | null
}

function FilesTab({ project }: FilesTabProps): JSX.Element {
  if (!project) {
    return (
      <div className="panel-empty">
        <p>No folder open.</p>
        <p className="panel-empty-sub">Open a folder to browse and edit its files here.</p>
      </div>
    )
  }

  return (
    <div className="panel-empty">
      <p>No files loaded.</p>
      <p className="panel-empty-sub">Open a folder to browse and edit its files here.</p>
    </div>
  )
}

export default FilesTab
