import { app } from 'electron'
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'fs'
import { join, dirname } from 'path'
import type { Conversation, HistoryData, Project } from '../shared/types'

function historyPath(): string {
  return join(app.getPath('userData'), 'history.json')
}

export function loadHistory(): HistoryData {
  const p = historyPath()
  if (!existsSync(p)) {
    return { projects: [], conversations: [] }
  }
  try {
    const raw = JSON.parse(readFileSync(p, 'utf8')) as Partial<HistoryData>
    const projects = Array.isArray(raw.projects) ? raw.projects : []
    const conversations = Array.isArray(raw.conversations)
      ? raw.conversations.map((c) => ({
          ...c,
          // "running" at startup becomes "failed".
          status: c.status === 'running' ? 'failed' : c.status
        }))
      : []
    return { projects, conversations }
  } catch {
    return { projects: [], conversations: [] }
  }
}

function saveHistory(data: HistoryData): void {
  const p = historyPath()
  mkdirSync(dirname(p), { recursive: true })
  writeFileSync(p, JSON.stringify(data, null, 2), 'utf8')
}

export function saveProject(project: Project): void {
  const data = loadHistory()
  const idx = data.projects.findIndex((p) => p.id === project.id)
  if (idx >= 0) {
    data.projects[idx] = project
  } else {
    data.projects.push(project)
  }
  saveHistory(data)
}

export function saveConversation(conversation: Conversation): void {
  const data = loadHistory()
  const idx = data.conversations.findIndex((c) => c.id === conversation.id)
  if (idx >= 0) {
    data.conversations[idx] = conversation
  } else {
    data.conversations.push(conversation)
  }
  saveHistory(data)
}
