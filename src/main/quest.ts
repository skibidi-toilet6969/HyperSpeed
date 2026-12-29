import { app } from 'electron'
import { execFile } from 'child_process'
import { promises as fs } from 'fs'
import { join } from 'path'
import type { ChatCompletionMessageParam } from 'openai/resources/chat/completions'
import type { ActionResult, PendingChange, PermissionMode, QuestState } from '../shared/types'
import { activeRuns, buildSystemPrompt, runAgentLoop, type ActiveRun } from './agent'
import { normalizeWorkspaceRoot } from './workspace'

interface QuestRuntimeState {
  conversationId: string
  projectPath: string
  baseCommit?: string
  worktreePath?: string
  pendingChanges: PendingChange[]
}

const questStates = new Map<string, QuestRuntimeState>()

// Track quest spec state from running runs so non-active updates still work.
export const activeQuests = new Map<string, QuestRuntimeState>()

function execGit(args: string[], cwd: string): Promise<{ stdout: string; stderr: string; code: number }> {
  return new Promise((resolve) => {
    execFile('git', args, { cwd, maxBuffer: 50 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        const code = typeof (err as { code?: number }).code === 'number' ? (err as { code?: number }).code! : 1
        resolve({ stdout: String(stdout ?? ''), stderr: String(stderr ?? err.message), code })
      } else {
        resolve({ stdout: String(stdout ?? ''), stderr: String(stderr ?? ''), code: 0 })
      }
    })
  })
}

function flattenText(items: { kind: string; text?: string }[]): string {
  return items
    .map((i) => (i.kind === 'assistant' && i.text ? i.text : ''))
    .filter(Boolean)
    .join('\n')
}

export async function checkGitClean(projectPath: string): Promise<{ ok: boolean; error?: string; baseCommit?: string }> {
  const top = await execGit(['rev-parse', '--is-inside-work-tree'], projectPath)
  if (top.code !== 0 || top.stdout.trim() !== 'true') {
    return { ok: false, error: 'Quest mode requires a Git repository.' }
  }
  const head = await execGit(['rev-parse', 'HEAD'], projectPath)
  if (head.code !== 0 || !head.stdout.trim()) {
    return { ok: false, error: 'Quest mode requires a repository with at least one commit.' }
  }
  const status = await execGit(['status', '--porcelain'], projectPath)
  if (status.code !== 0) {
    return { ok: false, error: `Could not check git status: ${status.stderr.trim()}` }
  }
  const dirtyLines = status.stdout
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0)
    .filter((line) => {
      const pathPart = line.slice(3).trim()
      return !pathPart.startsWith('.hyperspeed/') && pathPart !== '.hyperspeed'
    })
  if (dirtyLines.length > 0) {
    return { ok: false, error: 'Quest mode requires a clean git working tree (ignoring .hyperspeed/).' }
  }
  return { ok: true, baseCommit: head.stdout.trim() }
}

export async function createWorktree(
  conversationId: string,
  projectPath: string,
  baseCommit: string
): Promise<{ worktreePath: string } | { error: string }> {
  const root = normalizeWorkspaceRoot(projectPath)
  const worktreesRoot = join(app.getPath('userData'), 'quest-worktrees')
  await fs.mkdir(worktreesRoot, { recursive: true })
  const worktreePath = join(worktreesRoot, `quest-${conversationId.slice(0, 12)}-${Date.now()}`)
  const res = await execGit(['worktree', 'add', '--detach', worktreePath, baseCommit], root)
  if (res.code !== 0) {
    return { error: `Failed to create worktree: ${res.stderr.trim()}` }
  }
  return { worktreePath }
}

export async function removeWorktree(projectPath: string, worktreePath: string): Promise<void> {
  const root = normalizeWorkspaceRoot(projectPath)
  await execGit(['worktree', 'remove', '--force', worktreePath], root)
  await fs.rm(worktreePath, { recursive: true, force: true }).catch(() => {})
  await execGit(['worktree', 'prune'], root).catch(() => {})
}

export function saveQuestState(conversationId: string, state: QuestRuntimeState): void {
  questStates.set(conversationId, state)
}

export function getQuestState(conversationId: string): QuestRuntimeState | undefined {
  return questStates.get(conversationId)
}

export async function generateQuestSpec(
  conversationId: string,
  projectPath: string,
  goal: string,
  emit: (event: import('../shared/types').AgentEvent) => void
): Promise<{ ok: boolean; spec?: string; error?: string }> {
  if (activeRuns.size > 0) {
    return { ok: false, error: 'Another agent run is already active.' }
  }
  const controller = new AbortController()
  const run: ActiveRun = {
    conversationId,
    controller,
    pendingApprovals: new Map()
  }
  activeRuns.set(conversationId, run)
  emit({ type: 'status', conversationId, status: 'running' })

  const runtime: QuestRuntimeState = {
    conversationId,
    projectPath: normalizeWorkspaceRoot(projectPath),
    pendingChanges: []
  }
  activeQuests.set(conversationId, runtime)

  try {
    const systemPrompt = await buildSystemPrompt(projectPath)
    const messages: ChatCompletionMessageParam[] = [
      { role: 'system', content: systemPrompt },
      {
        role: 'user',
        content:
          `Goal: ${goal}\n\n` +
          'Write a concrete, concise implementation spec with these sections: Goal, Files to change, Steps, Done when.\n' +
          'Use read-only tools only if you need to inspect the codebase. Do not modify files.\n' +
          'Return only the spec text.'
      }
    ]
    const result = await runAgentLoop({
      conversationId,
      workdir: projectPath,
      messages,
      emit,
      run,
      maxCalls: 10,
      readOnly: true
    })
    if (result.status === 'failed') {
      emit({ type: 'run_end', conversationId, status: 'failed' })
      return { ok: false, error: result.error ?? 'Failed to write quest spec.' }
    }
    if (result.status === 'cancelled') {
      emit({ type: 'run_end', conversationId, status: 'idle' })
      return { ok: false, error: 'Cancelled' }
    }
    const spec = result.finalText.trim()
    if (!spec) {
      emit({ type: 'run_end', conversationId, status: 'failed' })
      return { ok: false, error: 'Model returned an empty spec.' }
    }
    emit({
      type: 'quest_state',
      conversationId,
      quest: {
        status: 'spec_ready',
        goal,
        spec
      }
    })
    emit({ type: 'run_end', conversationId, status: 'done' })
    return { ok: true, spec }
  } finally {
    activeRuns.delete(conversationId)
  }
}

export async function approveQuestSpec(
  conversationId: string,
  projectPath: string,
  goal: string,
  spec: string,
  emit: (event: import('../shared/types').AgentEvent) => void,
  permissionMode: PermissionMode = 'review'
): Promise<ActionResult> {
  if (activeRuns.size > 0) {
    return { ok: false, error: 'Another agent run is already active.' }
  }
  const gitCheck = await checkGitClean(projectPath)
  if (!gitCheck.ok) {
    emit({
      type: 'quest_state',
      conversationId,
      quest: {
        status: 'failed',
        goal,
        spec,
        error: gitCheck.error
      }
    })
    return { ok: false, error: gitCheck.error }
  }

  const wt = await createWorktree(conversationId, projectPath, gitCheck.baseCommit!)
  if ('error' in wt) {
    emit({
      type: 'quest_state',
      conversationId,
      quest: {
        status: 'failed',
        goal,
        spec,
        error: wt.error
      }
    })
    return { ok: false, error: wt.error }
  }

  const controller = new AbortController()
  const run: ActiveRun = {
    conversationId,
    controller,
    pendingApprovals: new Map()
  }
  activeRuns.set(conversationId, run)
  emit({ type: 'status', conversationId, status: 'running' })

  const runtime: QuestRuntimeState = {
    conversationId,
    projectPath: normalizeWorkspaceRoot(projectPath),
    baseCommit: gitCheck.baseCommit,
    worktreePath: wt.worktreePath,
    pendingChanges: []
  }
  activeQuests.set(conversationId, runtime)

  const pendingChanges: PendingChange[] = []

  emit({
    type: 'quest_state',
    conversationId,
    quest: {
      status: 'running',
      goal,
      spec,
      worktreePath: wt.worktreePath,
      baseCommit: gitCheck.baseCommit
    }
  })

  try {
    const systemPrompt = await buildSystemPrompt(projectPath)
    const messages: ChatCompletionMessageParam[] = [
      { role: 'system', content: systemPrompt },
      {
        role: 'user',
        content:
          `Goal: ${goal}\n\nSpec:\n${spec}\n\nImplement this spec inside the quest worktree. Read files before editing them. Finish with a short summary of changed files.`
      }
    ]
    const result = await runAgentLoop({
      conversationId,
      workdir: wt.worktreePath,
      messages,
      emit,
      run,
      maxCalls: 50,
      autoApproveWrites: true,
      autoApproveCommands: permissionMode === 'full',
      allowSubagent: true,
      onWorktreeChange: (change) => {
        pendingChanges.push(change)
      }
    })

    if (result.status === 'failed') {
      await removeWorktree(projectPath, wt.worktreePath)
      emit({
        type: 'quest_state',
        conversationId,
        quest: {
          status: 'failed',
          goal,
          spec,
          error: result.error
        }
      })
      emit({ type: 'run_end', conversationId, status: 'failed' })
      return { ok: false, error: result.error }
    }

    if (result.status === 'cancelled') {
      await removeWorktree(projectPath, wt.worktreePath)
      emit({
        type: 'quest_state',
        conversationId,
        quest: {
          status: 'discarded',
          goal,
          spec
        }
      })
      emit({ type: 'run_end', conversationId, status: 'idle' })
      return { ok: true }
    }

    // Review: git add -A -- . ':!.hyperspeed', then diff --cached --binary HEAD.
    const addRes = await execGit(['add', '-A', '--', '.', ':!.hyperspeed'], wt.worktreePath)
    if (addRes.code !== 0) {
      const err = `git add failed: ${addRes.stderr.trim()}`
      emit({
        type: 'quest_state',
        conversationId,
        quest: { status: 'failed', goal, spec, error: err, worktreePath: wt.worktreePath }
      })
      emit({ type: 'run_end', conversationId, status: 'failed' })
      return { ok: false, error: err }
    }
    const diffRes = await execGit(['diff', '--cached', '--binary', 'HEAD'], wt.worktreePath)
    if (diffRes.code !== 0) {
      const err = `git diff failed: ${diffRes.stderr.trim()}`
      emit({
        type: 'quest_state',
        conversationId,
        quest: { status: 'failed', goal, spec, error: err, worktreePath: wt.worktreePath }
      })
      emit({ type: 'run_end', conversationId, status: 'failed' })
      return { ok: false, error: err }
    }
    const statRes = await execGit(['diff', '--cached', '--numstat', 'HEAD'], wt.worktreePath)
    const namesRes = await execGit(['diff', '--cached', '--name-only', 'HEAD'], wt.worktreePath)
    const changedFiles = namesRes.stdout
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean)
    let additions = 0
    let deletions = 0
    for (const line of statRes.stdout.split(/\r?\n/)) {
      const [a, d] = line.split('\t')
      additions += parseInt(a, 10) || 0
      deletions += parseInt(d, 10) || 0
    }

    const quest: QuestState = {
      status: 'review',
      goal,
      spec,
      worktreePath: wt.worktreePath,
      baseCommit: gitCheck.baseCommit,
      changedFiles,
      diff: diffRes.stdout,
      additions,
      deletions
    }
    runtime.pendingChanges = pendingChanges.length > 0 ? pendingChanges : []
    emit({ type: 'quest_state', conversationId, quest })
    emit({ type: 'run_end', conversationId, status: 'done' })
    return { ok: true }
  } finally {
    activeRuns.delete(conversationId)
  }
}

export async function applyQuest(
  conversationId: string,
  projectPath: string,
  quest: QuestState
): Promise<ActionResult> {
  if (!quest.diff || !quest.worktreePath) {
    return { ok: false, error: 'No quest diff available to apply.' }
  }
  const root = normalizeWorkspaceRoot(projectPath)
  const patchFile = join(app.getPath('userData'), `quest-${conversationId}.patch`)
  await fs.writeFile(patchFile, quest.diff, 'utf8')
  try {
    const res = await execGit(['apply', patchFile], root)
    if (res.code !== 0) {
      return { ok: false, error: res.stderr.trim() || 'git apply failed' }
    }
    await removeWorktree(projectPath, quest.worktreePath)
    return { ok: true }
  } finally {
    await fs.rm(patchFile, { force: true }).catch(() => {})
  }
}

export async function discardQuest(projectPath: string, worktreePath?: string): Promise<void> {
  if (worktreePath) {
    await removeWorktree(projectPath, worktreePath)
  }
}

export { flattenText, questStates }
