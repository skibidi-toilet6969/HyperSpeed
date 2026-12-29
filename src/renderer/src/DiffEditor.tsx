import { useEffect, useRef, type JSX } from 'react'
import * as monaco from 'monaco-editor'

window.MonacoEnvironment = {
  getWorker() {
    const baseUrl = new URL('.', window.location.href).href
    return new Worker(new URL('monaco-worker/monaco-editor.worker.js', baseUrl).href, {
      type: 'module'
    })
  }
}

interface DiffEditorProps {
  original: string
  modified: string
  language?: string
}

function DiffEditor({
  original,
  modified,
  language = 'plaintext'
}: DiffEditorProps): JSX.Element {
  const hostRef = useRef<HTMLDivElement>(null)
  const editorRef = useRef<monaco.editor.IStandaloneDiffEditor | null>(null)

  useEffect(() => {
    if (!hostRef.current) return
    const editor = monaco.editor.createDiffEditor(hostRef.current, {
      theme: 'vs-dark',
      automaticLayout: true,
      minimap: { enabled: false },
      fontSize: 13,
      readOnly: true,
      scrollBeyondLastLine: false,
      renderSideBySide: false
    })
    editorRef.current = editor
    return () => {
      editor.dispose()
      editorRef.current = null
    }
  }, [])

  useEffect(() => {
    const editor = editorRef.current
    if (!editor) return
    const model = editor.getModel()
    if (!model) {
      editor.setModel({
        original: monaco.editor.createModel(original, language),
        modified: monaco.editor.createModel(modified, language)
      })
    } else {
      model.original.setValue(original)
      model.modified.setValue(modified)
      monaco.editor.setModelLanguage(model.original, language)
      monaco.editor.setModelLanguage(model.modified, language)
    }
  }, [original, modified, language])

  return <div ref={hostRef} className="diff-host" />
}

export default DiffEditor
