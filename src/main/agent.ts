import type { ChatCompletionMessageParam } from 'openai/resources/chat/completions'
import { promises as fs } from 'fs'
import { join } from 'path'
import type {
  AgentEvent,
  ApprovalItem,
  ConversationItem,
  PendingChange,
  RunInput,
  SubagentItem,
  ToolItem,
  ToolName
} from '../shared/types'
import { callChat, type LlmToolDef } from './llm'
import {
  executeTool,
  toolsForContext,
  type ToolContext
} from './tools'
import { normalizeWorkspaceRoot } from './workspace'

export const HYPERSPEED_SYSTEM_PROMPT =
  'You are HyperSpeed, a coding agent working inside the user\'s project folder.\n' +
  'Read a file before you edit it. Make the smallest change that completes the task.\n' +
  'Use only the provided tools. Never invent file contents or command results.\n' +
  'Use spawn_subagent only to explore code across many files. Put all needed context in the task.\n' +
  'Do only what the user asked. When finished, list the files changed in 3 lines or fewer.'

export async function buildSystemPrompt(projectPath: string): Promise<string> {
  const overviewPath = join(projectPath, '.hyperspeed', 'wiki', 'overview.md')
  try {
    const overview = await fs.readFile(overviewPath, 'utf8')
    if (overview.trim()) {
      return `${HYPERSPEED_SYSTEM_PROMPT}\n\n${overview}`
    }
  } catch {
    // Wiki overview does not exist yet.
  }
  return HYPERSPEED_SYSTEM_PROMPT
}

export interface ActiveRun {
  conversationId: string
  controller: AbortController
  pendingApprovals: Map<
    string,
    {
      resolve: (approved: boolean) => void
      item: ApprovalItem
    }
  >
}

export const activeRuns = new Map<string, ActiveRun>()

let pendingApprovalSeq = 0

export interface RunEmit {
  (event: AgentEvent): void
}

function isToolName(name: string): name is ToolName {
  return (
    name === 'list_dir' ||
    name === 'read_file' ||
    name === 'write_file' ||
    name === 'edit_file' ||
    name === 'search_text' ||
    name === 'run_command' ||
    name === 'spawn_subagent'
  )
}

export function convertItemsToMessages(items: ConversationItem[]): ChatCompletionMessageParam[] {
  const messages: ChatCompletionMessageParam[] = []
  for (const item of items) {
    if (item.kind === 'user') {
      messages.push({ role: 'user', content: item.text })
    } else if (item.kind === 'assistant' && item.text.trim()) {
      messages.push({ role: 'assistant', content: item.text })
    } else if (item.kind === 'tool' && item.status === 'done') {
      // Tool results already handled inside the conversation flow; keep visible summary as assistant text
      messages.push({
        role: 'user',
        content: `[Tool ${item.name} result]: ${item.result ?? ''}`
      })
    }
  }
  return messages
}

export async function runSubagentLoop(
  task: string,
  workdir: string,
  signal: AbortSignal,
  onProgress?: (actions: number) => void
): Promise<{ actions: number; answer: string }> {
  const messages: ChatCompletionMessageParam[] = [
    {
      role: 'system',
      content:
        'You are a read-only exploration helper. You can only use list_dir, read_file, and search_text. Return a concise final answer for the parent agent.'
    },
    { role: 'user', content: task }
  ]
  const tools: LlmToolDef[] = toolsForContext({ workdir, readOnly: true })
  let actions = 0

  for (let call = 0; call < 10; call++) {
    if (signal.aborted) throw new Error('Cancelled')
    const response = await callChat(messages, tools, { signal })
    if (response.toolCalls.length === 0) {
      return { actions, answer: response.content.slice(0, 4000) }
    }
    messages.push({
      role: 'assistant',
      content: response.content || null,
      tool_calls: response.toolCalls.map((tc) => ({
        id: tc.id,
        type: 'function' as const,
        function: { name: tc.name, arguments: tc.arguments }
      }))
    })
    for (const tc of response.toolCalls) {
      if (signal.aborted) throw new Error('Cancelled')
      actions++
      onProgress?.(actions)
      let args: Record<string, unknown> = {}
      let parseError: string | null = null
      try {
        const parsed = JSON.parse(tc.arguments || '{}')
        if (parsed && typeof parsed === 'object') args = parsed as Record<string, unknown>
        else parseError = 'Tool arguments must be a JSON object.'
      } catch (err) {
        parseError = `Invalid JSON arguments: ${err instanceof Error ? err.message : String(err)}`
      }
      let resultText: string
      if (parseError) {
        resultText = parseError
      } else {
        const allowed =
          tc.name === 'list_dir' || tc.name === 'read_file' || tc.name === 'search_text'
        if (!allowed) {
          resultText = `Tool "${tc.name}" is not allowed in subagent.`
        } else {
          const res = await executeTool(tc.id, tc.name, args, {
            workdir: normalizeWorkspaceRoot(workdir),
            readOnly: true,
            signal
          })
          resultText = res.result
        }
      }
      messages.push({
        role: 'tool',
        tool_call_id: tc.id,
        content: resultText
      })
    }
  }

  // Hit max model calls: ask for final answer with no tools.
  const finalResp = await callChat(
    [
      ...messages,
      {
        role: 'user',
        content: 'Reached model call limit. Provide your best concise final answer now.'
      }
    ],
    undefined,
    { signal }
  )
  return { actions, answer: finalResp.content.slice(0, 4000) }
}

export interface AgentLoopOptions {
  conversationId: string
  workdir: string
  messages: ChatCompletionMessageParam[]
  emit: RunEmit
  run: ActiveRun
  maxCalls: number
  autoApproveWrites?: boolean
  autoApproveCommands?: boolean
  readOnly?: boolean
  allowSubagent?: boolean
  onWorktreeChange?: (change: PendingChange) => void
}

export interface AgentLoopResult {
  finalText: string
  status: 'done' | 'failed' | 'cancelled'
  error?: string
  pendingChanges: PendingChange[]
}

export async function runAgentLoop(options: AgentLoopOptions): Promise<AgentLoopResult> {
  const { conversationId, workdir, emit, run, maxCalls } = options
  const messages = [...options.messages]
  const pendingChanges: PendingChange[] = []
  const signal = run.controller.signal
  let lastAssistantText = ''
  let batchCounter = 0

  const requestApproval = (payload: {
    callId: string
    tool: 'write_file' | 'edit_file' | 'run_command'
    title: string
    detail: string
    change?: Omit<PendingChange, 'requestId' | 'callId'>
  }): Promise<boolean> => {
    if (signal.aborted) return Promise.resolve(false)
    const { callId } = payload
    const requestId = `appr_${Date.now()}_${++pendingApprovalSeq}`
    const change: PendingChange | undefined = payload.change
      ? { ...payload.change, requestId, callId }
      : undefined
    const item: ApprovalItem = {
      id: requestId,
      kind: 'approval',
      requestId,
      callId,
      tool: payload.tool,
      title: payload.title,
      detail: payload.detail,
      status: 'pending'
    }
    emit({
      type: 'approval_request',
      conversationId,
      item,
      change
    })
    return new Promise<boolean>((resolve) => {
      run.pendingApprovals.set(requestId, { resolve, item })
      const onAbort = (): void => {
        if (run.pendingApprovals.delete(requestId)) {
          resolve(false)
        }
      }
      signal.addEventListener('abort', onAbort, { once: true })
    })
  }

  const ctx: ToolContext = {
    workdir: normalizeWorkspaceRoot(workdir),
    signal,
    autoApproveWrites: options.autoApproveWrites,
    autoApproveCommands: options.autoApproveCommands,
    readOnly: options.readOnly,
    requestApproval,
    onPendingChange: (change) => {
      pendingChanges.push(change)
      options.onWorktreeChange?.(change)
    },
    spawnSubagent: options.allowSubagent === false ? undefined : async (task, subSignal) => {
      return runSubagentLoop(task, workdir, subSignal ?? signal)
    }
  }

  const tools = toolsForContext(ctx)
  const allowedNames = new Set(tools.map((t) => t.function.name))

  for (let modelCall = 0; modelCall < maxCalls; modelCall++) {
    if (signal.aborted) {
      return { finalText: lastAssistantText, status: 'cancelled', pendingChanges }
    }

    const itemId = `asst_${Date.now()}_${modelCall}`
    emit({ type: 'assistant_start', conversationId, itemId })
    let response
    try {
      response = await callChat(messages, tools, {
        signal,
        onDelta: (delta) => {
          emit({ type: 'assistant_delta', conversationId, itemId, delta })
        }
      })
    } catch (err) {
      if (signal.aborted || (err instanceof Error && err.message === 'Cancelled')) {
        return { finalText: lastAssistantText, status: 'cancelled', pendingChanges }
      }
      const message = err instanceof Error ? err.message : String(err)
      emit({ type: 'assistant_end', conversationId, itemId, text: '' })
      return { finalText: lastAssistantText, status: 'failed', error: message, pendingChanges }
    }

    emit({ type: 'assistant_end', conversationId, itemId, text: response.content })
    if (response.content.trim()) lastAssistantText = response.content

    if (response.toolCalls.length === 0) {
      return { finalText: response.content, status: 'done', pendingChanges }
    }

    messages.push({
      role: 'assistant',
      content: response.content || null,
      tool_calls: response.toolCalls.map((tc) => ({
        id: tc.id,
        type: 'function' as const,
        function: { name: tc.name, arguments: tc.arguments }
      }))
    })

    const batchId = `batch_${++batchCounter}`

    for (const tc of response.toolCalls) {
      if (signal.aborted) {
        return { finalText: lastAssistantText, status: 'cancelled', pendingChanges }
      }

      const name: ToolName = isToolName(tc.name) ? tc.name : (tc.name as ToolName)
      const disallowed = !allowedNames.has(name)
      let args: Record<string, unknown> = {}
      let argsError: string | null = null
      try {
        const parsed = JSON.parse(tc.arguments || '{}')
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          args = parsed as Record<string, unknown>
        } else {
          argsError = 'Tool arguments must be a JSON object.'
        }
      } catch (err) {
        argsError = `Invalid JSON arguments: ${err instanceof Error ? err.message : String(err)}`
      }

      if (name === 'spawn_subagent') {
        const task = typeof args.task === 'string' ? args.task : ''
        const subItem: SubagentItem = {
          id: `sub_${tc.id}`,
          kind: 'subagent',
          callId: tc.id,
          batchId,
          task: task || '(missing task)',
          status: 'running',
          actions: 0
        }
        emit({ type: 'subagent_start', conversationId, item: subItem })
        let resultText = ''
        if (argsError) {
          emit({
            type: 'subagent_update',
            conversationId,
            itemId: subItem.id,
            status: 'error',
            answer: argsError
          })
          resultText = argsError
        } else if (!task) {
          emit({
            type: 'subagent_update',
            conversationId,
            itemId: subItem.id,
            status: 'error',
            answer: 'task is required'
          })
          resultText = 'Error: task is required.'
        } else {
          try {
            const subResult = await runSubagentLoop(task, workdir, signal, (actions) => {
              emit({
                type: 'subagent_update',
                conversationId,
                itemId: subItem.id,
                actions
              })
            })
            emit({
              type: 'subagent_update',
              conversationId,
              itemId: subItem.id,
              status: 'done',
              actions: subResult.actions,
              answer: subResult.answer
            })
            resultText = subResult.answer
          } catch (err) {
            if (signal.aborted || (err instanceof Error && err.message === 'Cancelled')) {
              emit({
                type: 'subagent_update',
                conversationId,
                itemId: subItem.id,
                status: 'cancelled'
              })
              messages.push({ role: 'tool', tool_call_id: tc.id, content: 'Cancelled' })
              return { finalText: lastAssistantText, status: 'cancelled', pendingChanges }
            }
            const message = err instanceof Error ? err.message : String(err)
            emit({
              type: 'subagent_update',
              conversationId,
              itemId: subItem.id,
              status: 'error',
              answer: message
            })
            resultText = `Subagent error: ${message}`
          }
        }
        messages.push({ role: 'tool', tool_call_id: tc.id, content: resultText })
        continue
      }

      const toolItem: ToolItem = {
        id: `tool_${tc.id}`,
        kind: 'tool',
        callId: tc.id,
        batchId,
        name,
        args,
        status: 'running'
      }
      emit({ type: 'tool_start', conversationId, item: toolItem })

      if (disallowed) {
        const msg = `Tool "${tc.name}" is not available in this mode.`
        emit({
          type: 'tool_update',
          conversationId,
          itemId: toolItem.id,
          patch: { status: 'error', result: msg }
        })
        messages.push({ role: 'tool', tool_call_id: tc.id, content: msg })
        continue
      }

      if (argsError) {
        emit({
          type: 'tool_update',
          conversationId,
          itemId: toolItem.id,
          patch: { status: 'error', result: argsError }
        })
        messages.push({ role: 'tool', tool_call_id: tc.id, content: argsError })
        continue
      }

      const result = await executeTool(tc.id, name, args, ctx)

      if (result.cancelled || signal.aborted) {
        emit({
          type: 'tool_update',
          conversationId,
          itemId: toolItem.id,
          patch: { status: 'cancelled', result: 'Cancelled' }
        })
        messages.push({ role: 'tool', tool_call_id: tc.id, content: 'Cancelled' })
        return { finalText: lastAssistantText, status: 'cancelled', pendingChanges }
      }

      if (result.rejected) {
        emit({
          type: 'tool_update',
          conversationId,
          itemId: toolItem.id,
          patch: { status: 'rejected', result: 'User rejected this action' }
        })
        messages.push({
          role: 'tool',
          tool_call_id: tc.id,
          content: 'User rejected this action'
        })
        continue
      }

      emit({
        type: 'tool_update',
        conversationId,
        itemId: toolItem.id,
        patch: { status: result.ok ? 'done' : 'error', result: result.result }
      })
      messages.push({ role: 'tool', tool_call_id: tc.id, content: result.result })
    }

    // Continue to next model call.
  }

  // Max 25 model calls reached: stop and tell the user.
  emit({
    type: 'notice',
    conversationId,
    item: {
      id: `notice_${Date.now()}`,
      kind: 'notice',
      level: 'warning',
      text: `Stopped after reaching the maximum of ${maxCalls} model calls.`
    }
  })
  return { finalText: lastAssistantText, status: 'done', pendingChanges }
}

export function resolveApproval(run: ActiveRun | undefined, requestId: string, approved: boolean): void {
  if (!run) return
  const pending = run.pendingApprovals.get(requestId)
  if (!pending) return
  run.pendingApprovals.delete(requestId)
  pending.resolve(approved)
}

export async function startAgentRun(
  input: RunInput,
  emit: RunEmit
): Promise<{ ok: boolean; error?: string }> {
  if (activeRuns.size > 0) {
    return { ok: false, error: 'Another agent run is already active.' }
  }
  const controller = new AbortController()
  const run: ActiveRun = {
    conversationId: input.conversationId,
    controller,
    pendingApprovals: new Map()
  }
  activeRuns.set(input.conversationId, run)
  emit({ type: 'status', conversationId: input.conversationId, status: 'running' })

  try {
    const systemPrompt = await buildSystemPrompt(input.projectPath)
    const history = convertItemsToMessages(input.items)
    const messages: ChatCompletionMessageParam[] = [
      { role: 'system', content: systemPrompt },
      ...history
    ]
    const result = await runAgentLoop({
      conversationId: input.conversationId,
      workdir: input.projectPath,
      messages,
      emit,
      run,
      maxCalls: 25,
      autoApproveWrites: input.permissionMode === 'full',
      autoApproveCommands: input.permissionMode === 'full'
    })
    if (result.status === 'failed') {
      emit({
        type: 'notice',
        conversationId: input.conversationId,
        item: {
          id: `notice_${Date.now()}`,
          kind: 'notice',
          level: 'error',
          text: result.error ?? 'Request failed.'
        }
      })
      emit({ type: 'run_end', conversationId: input.conversationId, status: 'failed' })
      return { ok: false, error: result.error }
    }
    if (result.status === 'cancelled') {
      emit({ type: 'run_end', conversationId: input.conversationId, status: 'idle' })
      return { ok: true }
    }
    emit({ type: 'run_end', conversationId: input.conversationId, status: 'done' })
    return { ok: true }
  } finally {
    activeRuns.delete(input.conversationId)
  }
}
