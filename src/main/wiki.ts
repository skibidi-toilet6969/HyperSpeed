import { promises as fs } from 'fs'
import { join, relative } from 'path'
import type { ChatCompletionMessageParam } from 'openai/resources/chat/completions'
import type { ActionResult } from '../shared/types'
import { callChat } from './llm'
import { isInsideRoot, normalizeWorkspaceRoot } from './workspace'

const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'out', '.hyperspeed'])
const SECRET_EXTS = new Set([
  '.env',
  '.key',
  '.pem',
  '.p12',
  '.pfx',
  '.jks',
  '.keystore',
  '.cer',
  '.crt',
  '.der'
])
const SECRET_PATTERNS = [/^\.env/i, /id_rsa/i, /id_ed25519/i, /secret/i, /credentials/i]

function isSecretFile(name: string): boolean {
  const lower = name.toLowerCase()
  const ext = lower.includes('.') ? lower.slice(lower.lastIndexOf('.')) : ''
  if (SECRET_EXTS.has(ext)) return true
  return SECRET_PATTERNS.some((p) => p.test(lower))
}

function isSourceFile(name: string): boolean {
  const ext = name.includes('.') ? name.slice(name.lastIndexOf('.')).toLowerCase() : ''
  return [
    '.ts',
    '.tsx',
    '.js',
    '.jsx',
    '.mjs',
    '.cjs',
    '.py',
    '.rs',
    '.go',
    '.java',
    '.c',
    '.cpp',
    '.h',
    '.hpp',
    '.cs',
    '.rb',
    '.php',
    '.swift',
    '.kt',
    '.css',
    '.scss',
    '.html',
    '.json',
    '.yml',
    '.yaml',
    '.toml',
    '.md',
    '.sh',
    '.ps1'
  ].includes(ext)
}

interface CollectedWikiInput {
  treeLines: string[]
  manifests: { path: string; content: string }[]
  sourceFiles: { path: string; content: string }[]
}

async function walkFiles(root: string, dir = '', acc: string[] = []): Promise<string[]> {
  let entries
  try {
    entries = await fs.readdir(join(root, dir), { withFileTypes: true })
  } catch {
    return acc
  }
  for (const entry of entries) {
    if (entry.isDirectory() && SKIP_DIRS.has(entry.name)) continue
    const rel = dir ? `${dir}/${entry.name}` : entry.name
    const full = join(root, rel)
    if (entry.isSymbolicLink()) {
      try {
        const { realpathSync } = await import('fs')
        if (!isInsideRoot(root, realpathSync(full))) continue
      } catch {
        continue
      }
    }
    if (entry.isDirectory()) {
      await walkFiles(root, rel, acc)
    } else if (entry.isFile()) {
      acc.push(rel)
    }
  }
  return acc
}

async function collectWikiInput(root: string): Promise<CollectedWikiInput> {
  const files = await walkFiles(root)
  const safeFiles = files.filter((rel) => !isSecretFile(rel.split('/').pop() ?? rel))

  const treeLines = safeFiles.slice(0, 400)

  const manifests: { path: string; content: string }[] = []
  for (const rel of safeFiles) {
    const base = rel.split('/').pop()!.toLowerCase()
    if (
      base === 'readme.md' ||
      base === 'package.json' ||
      base === 'cargo.toml' ||
      base === 'pyproject.toml' ||
      base === 'go.mod' ||
      base === 'requirements.txt'
    ) {
      try {
        const content = await fs.readFile(join(root, rel), 'utf8')
        const lines = content.split(/\r?\n/).slice(0, 200)
        manifests.push({
          path: rel,
          content: lines.map((l, i) => `${i + 1}: ${l}`).join('\n').slice(0, 8000)
        })
      } catch {
        // Ignore unreadable manifests.
      }
    }
  }

  const sourceFiles: { path: string; content: string }[] = []
  for (const rel of safeFiles) {
    if (sourceFiles.length >= 30) break
    const base = rel.split('/').pop() ?? rel
    if (!isSourceFile(base)) continue
    if (manifests.some((m) => m.path === rel)) continue
    try {
      const stat = await fs.stat(join(root, rel))
      if (stat.size > 200_000) continue
      const content = await fs.readFile(join(root, rel), 'utf8')
      if (content.includes('\0')) continue
      const lines = content.split(/\r?\n/)
      if (lines.length > 300) continue
      sourceFiles.push({
        path: rel,
        content: lines.map((l, i) => `${i + 1}: ${l}`).join('\n')
      })
    } catch {
      // Ignore.
    }
  }

  return { treeLines, manifests, sourceFiles }
}

function buildPrompt(input: CollectedWikiInput): string {
  const tree = input.treeLines.join('\n') || '(empty)'
  const manifestText = input.manifests
    .map((m) => `### ${m.path}\n${m.content}`)
    .join('\n\n')
  const sourceText = input.sourceFiles
    .map((s) => `### ${s.path}\n${s.content}`)
    .join('\n\n')
  return (
    `File tree:\n${tree}\n\n` +
    `README and manifests:\n${manifestText || '(none)'}\n\n` +
    `Source files (max 30):\n${sourceText || '(none)'}`
  )
}

async function generatePage(
  kind: 'overview' | 'architecture' | 'modules',
  repoContext: string
): Promise<string> {
  const prompts: Record<typeof kind, string> = {
    overview:
      'Write overview.md for this repository. Keep it under 400 words. Cover purpose, key directories, and how to build/run.',
    architecture:
      'Write architecture.md for this repository. Describe major components, data flow, and important boundaries.',
    modules:
      'Write modules.md for this repository. List key modules/directories and their responsibilities.'
  }
  const messages: ChatCompletionMessageParam[] = [
    {
      role: 'system',
      content:
        'You write concise Markdown repository wiki pages. Base everything strictly on the provided context. Return only Markdown.'
    },
    {
      role: 'user',
      content: `${repoContext}\n\nTask: ${prompts[kind]}`
    }
  ]
  const result = await callChat(messages, undefined)
  return result.content.trim()
}

export async function generateWiki(projectPath: string): Promise<ActionResult> {
  try {
    const root = normalizeWorkspaceRoot(projectPath)
    const input = await collectWikiInput(root)
    const repoContext = buildPrompt(input)
    const [overview, architecture, modules] = await Promise.all([
      generatePage('overview', repoContext),
      generatePage('architecture', repoContext),
      generatePage('modules', repoContext)
    ])
    const wikiDir = join(root, '.hyperspeed', 'wiki')
    await fs.mkdir(wikiDir, { recursive: true })
    await fs.writeFile(join(wikiDir, 'overview.md'), overview, 'utf8')
    await fs.writeFile(join(wikiDir, 'architecture.md'), architecture, 'utf8')
    await fs.writeFile(join(wikiDir, 'modules.md'), modules, 'utf8')
    return { ok: true }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}

export async function listWikiPages(projectPath: string): Promise<string[]> {
  const root = normalizeWorkspaceRoot(projectPath)
  const wikiDir = join(root, '.hyperspeed', 'wiki')
  try {
    const entries = await fs.readdir(wikiDir)
    return entries.filter((f) => f.endsWith('.md')).sort()
  } catch {
    return []
  }
}

export async function readWikiPage(projectPath: string, name: string): Promise<string | null> {
  if (!/^[a-zA-Z0-9_-]+\.md$/.test(name)) return null
  const root = normalizeWorkspaceRoot(projectPath)
  const wikiDir = join(root, '.hyperspeed', 'wiki')
  const target = join(wikiDir, name)
  const rel = relative(wikiDir, target)
  if (rel.startsWith('..')) return null
  try {
    return await fs.readFile(target, 'utf8')
  } catch {
    return null
  }
}
