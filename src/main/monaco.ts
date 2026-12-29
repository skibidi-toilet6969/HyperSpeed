import { promises as fs } from 'fs'
import { join } from 'path'
import { pathToFileURL } from 'url'

let workerUrl: string | null = null
const workerBundleDir = join(__dirname, '../renderer/monaco-worker')

export async function getMonacoWorkerUrl(): Promise<string> {
  if (workerUrl) return workerUrl
  const workerPath = join(workerBundleDir, 'monaco-editor.worker.js')
  await fs.access(workerPath)
  workerUrl = pathToFileURL(workerPath).toString()
  return workerUrl
}

export function getMonacoWorkerUrlSync(): string {
  return workerUrl ?? ''
}
