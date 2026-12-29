import { promises as fs } from 'fs'
import { spawn, execFileSync } from 'child_process'
import { join, relative, resolve } from 'path'
import type { PendingChange, ToolName } from '../shared/types'
import {
  isInsideRoot,
  normalizeWorkspaceRoot,
  readDir,
  readFile,
  resolveSafePath,
  writeFile
} from './workspace'

const SKIP_SEARCH_DIRS = new Set(['.git', 'node_modules', 'dist', 'out', '.hyperspeed'])

export interface ToolContext {
  workdir: string
  signal?: AbortSignal
  /** When true, file writes/edits are auto-approved (Quest worktree). */
  autoApproveWrites?: boolean
  /** When true, shell commands are auto-approved (Full permission mode). */
  autoApproveCommands?: boolean
  /** When true, write/edit tools are not available (subagent read-only). */
  readOnly?: boolean
  requestApproval?: (payload: {
    callId: string
    tool: 'write_file' | 'edit_file' | 'run_command'
    title: string
    detail: string
    change?: Omit<PendingChange, 'requestId' | 'callId'>
  }) => Promise<boolean>
  onPendingChange?: (change: PendingChange) => void
  spawnSubagent?: (task: string, signal?: AbortSignal) => Promise<{ actions: number; answer: string }>
}

export interface ToolExecutionResult {
  ok: boolean
  result: string
  rejected?: boolean
  cancelled?: boolean
}

function countDiffLines(before: string, after: string): { additions: number; deletions: number } {
  const a = before.split(/\r?\n/)
  const b = after.split(/\r?\n/)
  // Simple line-level diff counts (LCS) for small-ish files.
  const n = a.length
  const m = b.length
  let additions = 0
  let deletions = 0
  if (n * m > 4_000_000) {
    additions = Math.max(0, m - n)
    deletions = Math.max(0, n - m)
    return { additions, deletions }
  }
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0))
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      if (a[i] === b[j]) dp[i][j] = dp[i + 1][j + 1] + 1
      else dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1])
    }
  }
  const lcs = dp[0][0]
  additions = m - lcs
  deletions = n - lcs
  return { additions, deletions }
}

const LIST_DIR_DEF = {
  type: 'function' as const,
  function: {
    name: 'list_dir',
    description: 'List files and directories inside the workspace directory.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Relative path inside the workspace (empty for root).' }
      },
      required: ['path']
    }
  }
}

const READ_FILE_DEF = {
  type: 'function' as const,
  function: {
    name: 'read_file',
    description: 'Read a file inside the workspace. Returns at most 500 lines.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        start_line: { type: 'number' },
        end_line: { type: 'number' }
      },
      required: ['path']
    }
  }
}

const WRITE_FILE_DEF = {
  type: 'function' as const,
  function: {
    name: 'write_file',
    description: 'Write content to a file inside the workspace. Requires user approval.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        content: { type: 'string' }
      },
      required: ['path', 'content']
    }
  }
}

const EDIT_FILE_DEF = {
  type: 'function' as const,
  function: {
    name: 'edit_file',
    description:
      'Replace old_text with new_text in a file. old_text must match exactly once. Requires user approval.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        old_text: { type: 'string' },
        new_text: { type: 'string' }
      },
      required: ['path', 'old_text', 'new_text']
    }
  }
}

const SEARCH_TEXT_DEF = {
  type: 'function' as const,
  function: {
    name: 'search_text',
    description: 'Search for text across workspace files. Returns at most 50 matches.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string' }
      },
      required: ['query']
    }
  }
}

const RUN_COMMAND_DEF = {
  type: 'function' as const,
  function: {
    name: 'run_command',
    description: 'Run a shell command in the workspace directory. Requires approval. 120s timeout.',
    parameters: {
      type: 'object',
      properties: {
        command: { type: 'string' }
      },
      required: ['command']
    }
  }
}

const SPAWN_SUBAGENT_DEF = {
  type: 'function' as const,
  function: {
    name: 'spawn_subagent',
    description:
      'Spawn a read-only subagent to explore code across many files. Put all needed context in the task.',
    parameters: {
      type: 'object',
      properties: {
        task: { type: 'string' }
      },
      required: ['task']
    }
  }
}

export const ALL_TOOLS = [
  LIST_DIR_DEF,
  READ_FILE_DEF,
  WRITE_FILE_DEF,
  EDIT_FILE_DEF,
  SEARCH_TEXT_DEF,
  RUN_COMMAND_DEF,
  SPAWN_SUBAGENT_DEF
]

export const READ_ONLY_TOOLS = [LIST_DIR_DEF, READ_FILE_DEF, SEARCH_TEXT_DEF]

export const QUEST_SPEC_TOOLS = [LIST_DIR_DEF, READ_FILE_DEF, SEARCH_TEXT_DEF]

export function toolsForContext(ctx: ToolContext): typeof ALL_TOOLS {
  if (ctx.readOnly) return READ_ONLY_TOOLS
  return ALL_TOOLS
}

async function searchRecursive(
  root: string,
  dir: string,
  query: string,
  matches: string[],
  maxMatches: number
): Promise<void> {
  if (matches.length >= maxMatches) return
  let entries
  try {
    entries = await fs.readdir(dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const entry of entries) {
    if (matches.length >= maxMatches) return
    if (entry.isDirectory() && SKIP_SEARCH_DIRS.has(entry.name)) continue
    const full = join(dir, entry.name)
    if (entry.isSymbolicLink()) {
      try {
        const { realpathSync } = await import('fs')
        const real = realpathSync(full)
        if (!isInsideRoot(root, real)) continue
      } catch {
        continue
      }
    }
    if (entry.isDirectory()) {
      await searchRecursive(root, full, query, matches, maxMatches)
    } else if (entry.isFile()) {
      try {
        const stat = await fs.stat(full)
        if (stat.size > 1_500_000) continue
        const text = await fs.readFile(full, 'utf8')
        if (text.includes('\0')) continue
        const lines = text.split(/\r?\n/)
        const rel = relative(root, full).replace(/\\/g, '/')
        for (let i = 0; i < lines.length; i++) {
          if (lines[i].includes(query)) {
            matches.push(`${rel}:${i + 1}: ${lines[i].trim().slice(0, 200)}`)
            if (matches.length >= maxMatches) return
          }
        }
      } catch {
        // Ignore unreadable files.
      }
    }
  }
}

function runCommandWithTimeout(
  command: string,
  cwd: string,
  signal?: AbortSignal
): Promise<{ output: string; exitCode: number | null; timedOut: boolean; cancelled: boolean }> {
  return new Promise((resolvePromise) => {
    const isWin = process.platform === 'win32'
    const child = isWin
      ? spawn('cmd.exe', ['/d', '/s', '/c', command], { cwd, windowsHide: true })
      : spawn('/bin/sh', ['-c', command], { cwd })

    let output = ''
    let timedOut = false
    let cancelled = false

    const append = (chunk: Buffer): void => {
      output += chunk.toString('utf8')
      if (output.length > 10_000) {
        output = output.slice(output.length - 10_000)
      }
    }

    child.stdout.on('data', append)
    child.stderr.on('data', append)

    const timer = setTimeout(() => {
      timedOut = true
      try {
        if (isWin && child.pid) {
          execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
        } else {
          child.kill('SIGKILL')
        }
      } catch {
        child.kill()
      }
    }, 120_000)

    const onAbort = (): void => {
      cancelled = true
      try {
        if (isWin && child.pid) {
          execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
        } else {
          child.kill('SIGKILL')
        }
      } catch {
        child.kill()
      }
    }
    if (signal) {
      if (signal.aborted) onAbort()
      else signal.addEventListener('abort', onAbort, { once: true })
    }

    child.on('error', (err) => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      resolvePromise({ output: `Failed to run command: ${err.message}`, exitCode: 1, timedOut: false, cancelled })
    })

    child.on('close', (code) => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      resolvePromise({ output, exitCode: code, timedOut, cancelled })
    })
  })
}

export async function executeTool(
  callId: string,
  name: ToolName | string,
  rawArgs: Record<string, unknown>,
  ctx: ToolContext
): Promise<ToolExecutionResult> {
  const root = normalizeWorkspaceRoot(ctx.workdir)

  if (ctx.signal?.aborted) {
    return { ok: false, result: 'Cancelled', cancelled: true }
  }

  switch (name) {
    case 'list_dir': {
      const path = typeof rawArgs.path === 'string' ? rawArgs.path : ''
      try {
        const tree = await readDir(root, path)
        if (tree.entries.length === 0) return { ok: true, result: '(empty directory)' }
        return {
          ok: true,
          result: tree.entries
            .map((e) => `${e.kind === 'dir' ? '[dir]' : '[file]'} ${e.path}`)
            .join('\n')
        }
      } catch (err) {
        return { ok: false, result: `Error listing directory: ${err instanceof Error ? err.message : String(err)}` }
      }
    }
    case 'read_file': {
      const path = typeof rawArgs.path === 'string' ? rawArgs.path : ''
      if (!path) return { ok: false, result: 'Error: path is required.' }
      try {
        const content = await readFile(root, path)
        const lines = content.split(/\r?\n/)
        const startRaw = typeof rawArgs.start_line === 'number' ? Math.max(1, Math.floor(rawArgs.start_line)) : 1
        const endRaw =
          typeof rawArgs.end_line === 'number' ? Math.floor(rawArgs.end_line) : startRaw + 499
        const start = startRaw
        const end = Math.min(endRaw, start + 499, lines.length)
        const slice = lines.slice(start - 1, end)
        return {
          ok: true,
          result: slice.map((line, i) => `${start + i}: ${line}`).join('\n')
        }
      } catch (err) {
        return { ok: false, result: `Error reading file: ${err instanceof Error ? err.message : String(err)}` }
      }
    }
    case 'write_file': {
      const path = typeof rawArgs.path === 'string' ? rawArgs.path : ''
      const content = typeof rawArgs.content === 'string' ? rawArgs.content : ''
      if (!path) return { ok: false, result: 'Error: path is required.' }
      try {
        if (!ctx.autoApproveWrites) {
          if (!ctx.requestApproval) return { ok: false, result: 'Error: approval unavailable.' }
          const allowed = await ctx.requestApproval({
            callId,
            tool: 'write_file',
            title: `Write ${path}`,
            detail: path,
            change: {
              path,
              tool: 'write_file',
              beforeText: '',
              afterText: content,
              additions: countDiffLines('', content).additions,
              deletions: 0
            }
          })
          if (!allowed) return { ok: false, result: 'User rejected this action', rejected: true }
        }
        if (ctx.signal?.aborted) return { ok: false, result: 'Cancelled', cancelled: true }
        const full = resolveSafePath(root, path)
        let beforeText = ''
        try {
          beforeText = await fs.readFile(full, 'utf8')
        } catch {
          beforeText = ''
        }
        await writeFile(root, path, content)
        const counts = countDiffLines(beforeText, content)
        if (ctx.autoApproveWrites && ctx.onPendingChange) {
          ctx.onPendingChange({
            requestId: '',
            callId,
            path: relative(root, full).replace(/\\/g, '/'),
            tool: 'write_file',
            beforeText,
            afterText: content,
            additions: counts.additions,
            deletions: counts.deletions
          })
        }
        return { ok: true, result: `Wrote ${path} (${content.length} chars).` }
      } catch (err) {
        return { ok: false, result: `Error writing file: ${err instanceof Error ? err.message : String(err)}` }
      }
    }
    case 'edit_file': {
      const path = typeof rawArgs.path === 'string' ? rawArgs.path : ''
      const oldText = typeof rawArgs.old_text === 'string' ? rawArgs.old_text : ''
      const newText = typeof rawArgs.new_text === 'string' ? rawArgs.new_text : ''
      if (!path || !oldText) return { ok: false, result: 'Error: path and old_text are required.' }
      try {
        const current = await readFile(root, path)
        const first = current.indexOf(oldText)
        if (first === -1) {
          return { ok: false, result: 'Error: old_text was not found in file.' }
        }
        const second = current.indexOf(oldText, first + oldText.length)
        if (second !== -1) {
          return { ok: false, result: 'Error: old_text matches more than once; provide a unique snippet.' }
        }
        const afterText = current.slice(0, first) + newText + current.slice(first + oldText.length)
        const counts = countDiffLines(current, afterText)
        if (!ctx.autoApproveWrites) {
          if (!ctx.requestApproval) return { ok: false, result: 'Error: approval unavailable.' }
          const allowed = await ctx.requestApproval({
            callId,
            tool: 'edit_file',
            title: `Edit ${path}`,
            detail: path,
            change: {
              path,
              tool: 'edit_file',
              beforeText: current,
              afterText,
              additions: counts.additions,
              deletions: counts.deletions
            }
          })
          if (!allowed) return { ok: false, result: 'User rejected this action', rejected: true }
        }
        if (ctx.signal?.aborted) return { ok: false, result: 'Cancelled', cancelled: true }
        await writeFile(root, path, afterText)
        if (ctx.autoApproveWrites && ctx.onPendingChange) {
          const full = resolveSafePath(root, path)
          ctx.onPendingChange({
            requestId: '',
            callId,
            path: relative(root, full).replace(/\\/g, '/'),
            tool: 'edit_file',
            beforeText: current,
            afterText,
            additions: counts.additions,
            deletions: counts.deletions
          })
        }
        return { ok: true, result: `Edited ${path} successfully.` }
      } catch (err) {
        return { ok: false, result: `Error editing file: ${err instanceof Error ? err.message : String(err)}` }
      }
    }
    case 'search_text': {
      const query = typeof rawArgs.query === 'string' ? rawArgs.query : ''
      if (!query) return { ok: false, result: 'Error: query is required.' }
      const matches: string[] = []
      await searchRecursive(root, root, query, matches, 50)
      if (matches.length === 0) return { ok: true, result: 'No matches found.' }
      return { ok: true, result: matches.join('\n') }
    }
    case 'run_command': {
      const command = typeof rawArgs.command === 'string' ? rawArgs.command : ''
      if (!command) return { ok: false, result: 'Error: command is required.' }
      if (!ctx.autoApproveCommands) {
        if (!ctx.requestApproval) return { ok: false, result: 'Error: approval unavailable.' }
        const allowed = await ctx.requestApproval({
          callId,
          tool: 'run_command',
          title: command,
          detail: root
        })
        if (!allowed) return { ok: false, result: 'User rejected this action', rejected: true }
      }
      if (ctx.signal?.aborted) return { ok: false, result: 'Cancelled', cancelled: true }
      const res = await runCommandWithTimeout(command, root, ctx.signal)
      if (res.cancelled) return { ok: false, result: 'Cancelled', cancelled: true }
      if (res.timedOut) {
        return { ok: false, result: `Command timed out after 120s.\n${res.output}` }
      }
      const text = `Exit code: ${res.exitCode ?? 'unknown'}\n${res.output}`
      return { ok: res.exitCode === 0, result: text }
    }
    case 'spawn_subagent': {
      const task = typeof rawArgs.task === 'string' ? rawArgs.task : ''
      if (!task) return { ok: false, result: 'Error: task is required.' }
      if (!ctx.spawnSubagent) return { ok: false, result: 'Error: subagent unavailable.' }
      try {
        const result = await ctx.spawnSubagent(task, ctx.signal)
        return { ok: true, result: result.answer.slice(0, 4000) }
      } catch (err) {
        if (err instanceof Error && err.message === 'Cancelled') {
          return { ok: false, result: 'Cancelled', cancelled: true }
        }
        return { ok: false, result: `Subagent error: ${err instanceof Error ? err.message : String(err)}` }
      }
    }
    default:
      return { ok: false, result: `Unknown tool: ${String(name)}` }
  }
}

export function resolveToolPath(workdir: string, relPath: string): string {
  const root = normalizeWorkspaceRoot(workdir)
  return resolveSafePath(root, relPath)
}

export function joinPath(a: string, b: string): string {
  return resolve(a, b)
}
