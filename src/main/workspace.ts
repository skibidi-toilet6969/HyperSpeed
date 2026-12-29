import { promises as fs } from 'fs'
import { realpathSync, lstatSync } from 'fs'
import { join, resolve, relative, isAbsolute } from 'path'
import type { DirEntry, FileTree } from '../shared/types'

const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'out'])

export function normalizeWorkspaceRoot(projectPath: string): string {
  const absolute = resolve(projectPath)
  try {
    return realpathSync(absolute)
  } catch {
    return absolute
  }
}

export function isInsideRoot(root: string, candidate: string): boolean {
  const rel = relative(root, candidate)
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

/**
 * Resolve a path inside the workspace and reject anything that escapes it,
 * including via symlinks.
 */
export function resolveSafePath(projectPath: string, relPath: string): string {
  const root = normalizeWorkspaceRoot(projectPath)
  const target = resolve(root, relPath || '.')

  // If the target exists, resolve symlinks and ensure it stays inside root.
  try {
    const real = realpathSync(target)
    if (!isInsideRoot(root, real)) {
      throw new Error(`Path escapes workspace: ${relPath}`)
    }
    return real
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    if (code !== 'ENOENT') {
      throw err
    }
  }

  // Check every existing ancestor for symlinks that might escape the root.
  let current = target
  const checked = new Set<string>()
  while (current !== root && isInsideRoot(root, current) && !checked.has(current)) {
    checked.add(current)
    try {
      const real = realpathSync(current)
      // Walk down from the resolved ancestor through any remaining components (which do not exist).
      const remaining = relative(current, target)
      const finalPath = remaining ? join(real, remaining) : real
      // Re-check to ensure no existing symlink along the remaining path escapes.
      if (!isInsideRoot(root, real)) {
        throw new Error(`Path escapes workspace: ${relPath}`)
      }
      // Also verify the intended target itself after resolution of ancestor.
      let probe = finalPath
      const parts: string[] = []
      while (probe !== real && isInsideRoot(root, probe)) {
        try {
          const realProbe = realpathSync(probe)
          if (!isInsideRoot(root, realProbe)) {
            throw new Error(`Path escapes workspace: ${relPath}`)
          }
          break
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
          parts.push(probe)
          probe = resolve(probe, '..')
        }
      }
      return finalPath
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
    }
    const parent = resolve(current, '..')
    if (parent === current) break
    current = parent
  }

  // If root itself contains a symlink, target resolution was done against real root.
  if (!isInsideRoot(root, target)) {
    throw new Error(`Path escapes workspace: ${relPath}`)
  }
  return target
}

export async function readDir(projectPath: string, relPath: string): Promise<FileTree> {
  const root = normalizeWorkspaceRoot(projectPath)
  const dir = resolveSafePath(root, relPath || '')
  const entries = await fs.readdir(dir, { withFileTypes: true })
  const filtered: DirEntry[] = []
  for (const entry of entries) {
    if (entry.isDirectory() && SKIP_DIRS.has(entry.name)) continue
    if (entry.name === '.hyperspeed') continue
    const full = join(dir, entry.name)
    const rel = relative(root, full).replace(/\\/g, '/')
    if (entry.isSymbolicLink()) {
      try {
        const real = realpathSync(full)
        if (!isInsideRoot(root, real)) continue
        const st = lstatSync(full)
        void st
        const targetStat = await fs.stat(full).catch(() => null)
        if (!targetStat) continue
        filtered.push({
          name: entry.name,
          path: rel,
          kind: targetStat.isDirectory() ? 'dir' : 'file'
        })
      } catch {
        continue
      }
    } else {
      filtered.push({
        name: entry.name,
        path: rel,
        kind: entry.isDirectory() ? 'dir' : 'file'
      })
    }
  }
  filtered.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'dir' ? -1 : 1
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
  })
  return { path: relPath || '', entries: filtered }
}

export async function readFile(projectPath: string, relPath: string): Promise<string> {
  const root = normalizeWorkspaceRoot(projectPath)
  const file = resolveSafePath(root, relPath)
  return fs.readFile(file, 'utf8')
}

export async function writeFile(
  projectPath: string,
  relPath: string,
  content: string
): Promise<void> {
  const root = normalizeWorkspaceRoot(projectPath)
  const file = resolveSafePath(root, relPath)
  // Make sure parent directories exist but remain inside root.
  const parent = resolve(file, '..')
  if (!isInsideRoot(root, parent)) {
    throw new Error(`Path escapes workspace: ${relPath}`)
  }
  await fs.mkdir(parent, { recursive: true })
  await fs.writeFile(file, content, 'utf8')
}
