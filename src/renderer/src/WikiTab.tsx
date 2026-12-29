import { useEffect, useState, type JSX } from 'react'
import type { Project } from '../../shared/types'

interface WikiTabProps {
  project: Project | null
}

function WikiTab({ project }: WikiTabProps): JSX.Element {
  const [pages, setPages] = useState<string[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const [content, setContent] = useState<string>('')
  const [generating, setGenerating] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const refresh = async (proj: Project): Promise<void> => {
    try {
      const list = await window.api.listWikiPages(proj.path)
      setPages(list)
      if (list.length === 0) {
        setSelected(null)
        setContent('')
      } else if (!selected || !list.includes(selected)) {
        const first = list.includes('overview.md') ? 'overview.md' : list[0]
        setSelected(first)
        const text = await window.api.readWikiPage(proj.path, first)
        setContent(text ?? '')
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  useEffect(() => {
    setError(null)
    setSelected(null)
    setContent('')
    if (project) {
      void refresh(project)
    } else {
      setPages([])
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project?.id, project?.path])

  const generate = async (): Promise<void> => {
    if (!project) return
    setGenerating(true)
    setError(null)
    try {
      const res = await window.api.generateWiki(project.path)
      if (!res.ok) {
        setError(res.error ?? 'Failed to generate wiki.')
      } else {
        const list = await window.api.listWikiPages(project.path)
        setPages(list)
        const first = list.includes('overview.md') ? 'overview.md' : list[0] ?? null
        setSelected(first)
        if (first) {
          const text = await window.api.readWikiPage(project.path, first)
          setContent(text ?? '')
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setGenerating(false)
    }
  }

  const selectPage = async (name: string): Promise<void> => {
    if (!project) return
    setSelected(name)
    setError(null)
    try {
      const text = await window.api.readWikiPage(project.path, name)
      setContent(text ?? '')
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  if (!project) {
    return (
      <div className="panel-empty">
        <p>No folder open.</p>
        <p className="panel-empty-sub">Open a folder to generate a repository wiki.</p>
      </div>
    )
  }

  return (
    <div className="wiki-tab">
      <div className="wiki-toolbar">
        <button
          type="button"
          className="btn-primary btn-small"
          onClick={() => void generate()}
          disabled={generating}
        >
          {generating ? 'Generating…' : 'Generate Wiki'}
        </button>
        {error && <span className="wiki-error">{error}</span>}
      </div>

      {pages.length === 0 ? (
        <div className="panel-empty">
          <p>No wiki yet.</p>
          <p className="panel-empty-sub">Generate a wiki to map this repository.</p>
        </div>
      ) : (
        <div className="wiki-content">
          <div className="wiki-pages">
            {pages.map((page) => (
              <button
                key={page}
                type="button"
                className={'wiki-page-btn' + (page === selected ? ' wiki-page-active' : '')}
                onClick={() => void selectPage(page)}
              >
                {page}
              </button>
            ))}
          </div>
          <pre className="wiki-text">{content || '(empty page)'}</pre>
        </div>
      )}
    </div>
  )
}

export default WikiTab
