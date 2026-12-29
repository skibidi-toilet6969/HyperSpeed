import { useEffect, useRef, useState, type JSX } from 'react'
import * as monaco from 'monaco-editor'
import type { Project } from '../../shared/types'

window.MonacoEnvironment = {
  getWorker() {
    const baseUrl = new URL('.', window.location.href).href
    return new Worker(new URL('monaco-worker/monaco-editor.worker.js', baseUrl).href, {
      type: 'module'
    })
  }
}

interface FilesTabProps {
  project: Project | null
}

interface OpenFile {
  path: string
  content: string
}

interface TreeEntry {
  name: string
  path: string
  kind: 'file' | 'dir'
}

function languageFor(path: string): string {
  const ext = path.split('.').pop()?.toLowerCase() ?? ''
  const map: Record<string, string> = {
    ts: 'typescript',
    tsx: 'typescript',
    js: 'javascript',
    jsx: 'javascript',
    json: 'json',
    css: 'css',
    html: 'html',
    md: 'markdown',
    py: 'python',
    rs: 'rust',
    go: 'go',
    c: 'c',
    cpp: 'cpp',
    h: 'c',
    yml: 'yaml',
    yaml: 'yaml'
  }
  return map[ext] ?? 'plaintext'
}

function FilesTab({ project }: FilesTabProps): JSX.Element {
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const [dirs, setDirs] = useState<Record<string, TreeEntry[]>>({})
  const [files, setFiles] = useState<OpenFile[]>([])
  const [activePath, setActivePath] = useState<string | null>(null)
  const [dirty, setDirty] = useState<Set<string>>(new Set())
  const [error, setError] = useState<string | null>(null)

  const editorHostRef = useRef<HTMLDivElement>(null)
  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null)
  const activePathRef = useRef<string | null>(null)
  const filesRef = useRef<OpenFile[]>([])
  const dirtyRef = useRef<Set<string>>(new Set())
  const saveRef = useRef<() => Promise<void>>(async () => {})

  useEffect(() => {
    filesRef.current = files
  }, [files])
  useEffect(() => {
    dirtyRef.current = dirty
  }, [dirty])
  useEffect(() => {
    activePathRef.current = activePath
  }, [activePath])

  const loadDir = async (relPath: string): Promise<void> => {
    if (!project) return
    try {
      const tree = await window.api.readDir(project.path, relPath)
      setDirs((prev) => ({ ...prev, [relPath]: tree.entries }))
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  useEffect(() => {
    setExpanded(new Set())
    setDirs({})
    setFiles([])
    setActivePath(null)
    setDirty(new Set())
    setError(null)
    if (project) {
      void loadDir('')
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project?.id, project?.path])

  const openFile = async (relPath: string): Promise<void> => {
    if (!project) return
    setError(null)
    if (filesRef.current.some((f) => f.path === relPath)) {
      setActivePath(relPath)
      return
    }
    try {
      const content = await window.api.readFile(project.path, relPath)
      setFiles((prev) => [...prev, { path: relPath, content }])
      setActivePath(relPath)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const toggleDir = async (relPath: string): Promise<void> => {
    if (!expanded.has(relPath)) {
      await loadDir(relPath)
      setExpanded((prev) => new Set(prev).add(relPath))
    } else {
      setExpanded((prev) => {
        const next = new Set(prev)
        next.delete(relPath)
        return next
      })
    }
  }

  const closeTab = (relPath: string): void => {
    const remaining = filesRef.current.filter((f) => f.path !== relPath)
    setFiles(remaining)
    setDirty((prev) => {
      const next = new Set(prev)
      next.delete(relPath)
      return next
    })
    if (activePathRef.current === relPath) {
      setActivePath(remaining.length ? remaining[remaining.length - 1].path : null)
    }
  }

  const saveActive = async (): Promise<void> => {
    const relPath = activePathRef.current
    if (!project || !relPath) return
    const file = filesRef.current.find((f) => f.path === relPath)
    if (!file) return
    const content = editorRef.current ? editorRef.current.getValue() : file.content
    try {
      await window.api.writeFile(project.path, relPath, content)
      setFiles((prev) => prev.map((f) => (f.path === relPath ? { ...f, content } : f)))
      setDirty((prev) => {
        const next = new Set(prev)
        next.delete(relPath)
        return next
      })
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  saveRef.current = saveActive

  // Ctrl/Cmd+S saves the active file.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault()
        void saveRef.current()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // Create Monaco editor once.
  useEffect(() => {
    if (!editorHostRef.current) return
    const editor = monaco.editor.create(editorHostRef.current, {
      value: '',
      language: 'plaintext',
      theme: 'vs-dark',
      automaticLayout: true,
      minimap: { enabled: false },
      fontSize: 13,
      fontFamily: "ui-monospace, 'SFMono-Regular', 'Cascadia Mono', Menlo, Consolas, monospace",
      scrollBeyondLastLine: false,
      lineNumbers: 'on',
      padding: { top: 10 }
    })
    editorRef.current = editor

    const sub = editor.onDidChangeModelContent(() => {
      const cur = activePathRef.current
      if (!cur) return
      const val = editor.getValue()
      setFiles((prev) => prev.map((f) => (f.path === cur ? { ...f, content: val } : f)))
      if (!dirtyRef.current.has(cur)) {
        setDirty((prev) => new Set(prev).add(cur))
      }
    })

    return () => {
      sub.dispose()
      editor.dispose()
      editorRef.current = null
    }
  }, [])

  // Load the active file into the editor when switching tabs.
  useEffect(() => {
    const editor = editorRef.current
    if (!editor) return
    const file = filesRef.current.find((f) => f.path === activePath)
    if (!file) {
      editor.setValue('')
      return
    }
    const model = editor.getModel()
    if (model) monaco.editor.setModelLanguage(model, languageFor(file.path))
    editor.setValue(file.content)
  }, [activePath])

  if (!project) {
    return (
      <div className="panel-empty">
        <p>No folder open.</p>
        <p className="panel-empty-sub">Open a folder to browse and edit its files here.</p>
      </div>
    )
  }

  const renderEntries = (relPath: string, depth: number): JSX.Element[] => {
    const entries = dirs[relPath]
    if (!entries) return []
    return entries.map((entry) => {
      const full = entry.path
      const isExpanded = expanded.has(full)
      return (
        <div key={full}>
          <button
            type="button"
            className={
              'file-row' +
              (entry.kind === 'file' && activePath === full ? ' file-row-active' : '')
            }
            style={{ paddingLeft: 8 + depth * 14 }}
            onClick={() => {
              if (entry.kind === 'dir') void toggleDir(full)
              else void openFile(full)
            }}
            title={full}
          >
            <span className="file-kind">{entry.kind === 'dir' ? (isExpanded ? '▾' : '▸') : '·'}</span>
            <span className="file-name">{entry.name}</span>
            {entry.kind === 'file' && dirty.has(full) && <span className="file-dirty">●</span>}
          </button>
          {entry.kind === 'dir' && isExpanded && (
            <div>{renderEntries(full, depth + 1)}</div>
          )}
        </div>
      )
    })
  }

  return (
    <div className="files-tab">
      <div className="files-tree">
        <div className="files-root">{project.name}</div>
        {error && <div className="files-error">{error}</div>}
        {renderEntries('', 0)}
      </div>
      <div className="files-editor-wrap">
        {files.length > 0 && (
          <div className="file-tabs">
            {files.map((f) => (
              <div
                key={f.path}
                className={'file-tab' + (f.path === activePath ? ' file-tab-active' : '')}
                role="tab"
                aria-selected={f.path === activePath}
                onClick={() => setActivePath(f.path)}
              >
                <span className="file-tab-name">{f.path.split('/').pop()}</span>
                {dirty.has(f.path) && <span className="file-tab-dirty">●</span>}
                <button
                  type="button"
                  className="file-tab-close"
                  onClick={(e) => {
                    e.stopPropagation()
                    closeTab(f.path)
                  }}
                  aria-label={`Close ${f.path}`}
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        )}
        <div className={'files-editor' + (!activePath ? ' files-editor-hidden' : '')}>
          <div ref={editorHostRef} className="files-editor-host" />
        </div>
        {!activePath && <div className="files-editor-empty">Select a file to edit</div>}
      </div>
    </div>
  )
}

export default FilesTab
