import OpenAI, { APIError } from 'openai'
import type { ChatCompletionMessageParam } from 'openai/resources/chat/completions'
import { getApiKey, getSettingsView } from './settings'

export interface LlmToolDef {
  type: 'function'
  function: {
    name: string
    description: string
    parameters: Record<string, unknown>
  }
}

export interface LlmCallHandlers {
  onDelta?(delta: string): void
  signal?: AbortSignal
}

export interface LlmResult {
  content: string
  toolCalls: { id: string; name: string; arguments: string }[]
}

class AnthropicHttpError extends Error {
  status: number
  retryAfterMs?: number

  constructor(status: number, message: string, retryAfterMs?: number) {
    super(message)
    this.name = 'AnthropicHttpError'
    this.status = status
    this.retryAfterMs = retryAfterMs
  }
}

const ANTHROPIC_MAX_TOKENS = 8192

function isCancelledError(err: unknown): boolean {
  if (!err) return false
  if (err instanceof Error) {
    if (err.name === 'AbortError' || err.name === 'APIUserAbortError') return true
    if (err.message === 'Cancelled') return true
  }
  return false
}

function isRetryable(err: unknown): boolean {
  if (err instanceof AnthropicHttpError) {
    if (err.status === 429 || err.status >= 500) return true
    if (err.status >= 400 && err.status < 500) return false
  }
  if (err instanceof APIError || err instanceof Error) {
    const anyErr = err as { status?: number; name?: string; code?: string }
    if (anyErr.name === 'AbortError' || anyErr.name === 'APIUserAbortError') return false
    if (typeof anyErr.status === 'number') {
      return anyErr.status === 429 || anyErr.status >= 500
    }
    if (anyErr.code === 'ECONNRESET' || anyErr.code === 'ETIMEDOUT' || anyErr.code === 'ECONNREFUSED') {
      return true
    }
    if (err.name === 'APIConnectionError' || err.name === 'APIConnectionTimeoutError') return true
  }
  const message = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase()
  if (message.includes('abort') || message.includes('cancel')) return false
  return true
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('Cancelled'))
      return
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = (): void => {
      clearTimeout(timer)
      reject(new Error('Cancelled'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

interface AnthropicMessage {
  role: 'user' | 'assistant'
  content: string | Array<Record<string, unknown>>
}

interface PreparedAnthropicRequest {
  system?: string
  messages: AnthropicMessage[]
}

function normalizeToolArguments(raw: string): string {
  const trimmed = raw.trim()
  return trimmed.length > 0 ? trimmed : '{}'
}

function extractTextContent(content: unknown): string {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    const parts: string[] = []
    for (const part of content) {
      if (typeof part === 'string') {
        parts.push(part)
      } else if (part && typeof part === 'object') {
        const record = part as { type?: unknown; text?: unknown }
        if (typeof record.text === 'string') {
          parts.push(record.text)
        }
      }
    }
    return parts.join('\n')
  }
  return ''
}

function prepareAnthropicRequest(
  rawMessages: ChatCompletionMessageParam[]
): PreparedAnthropicRequest {
  const systemParts: string[] = []
  const turns: AnthropicMessage[] = []

  const pushTurn = (role: 'user' | 'assistant', block: string | Array<Record<string, unknown>>): void => {
    if (typeof block === 'string') {
      if (!block.trim()) return
      const prev = turns[turns.length - 1]
      if (prev && prev.role === role && typeof prev.content === 'string') {
        prev.content = `${prev.content}\n\n${block}`
        return
      }
      turns.push({ role, content: block })
      return
    }

    if (block.length === 0) return
    const prev = turns[turns.length - 1]
    if (prev && prev.role === role) {
      if (Array.isArray(prev.content)) {
        prev.content.push(...block)
      } else if (typeof prev.content === 'string' && prev.content.trim()) {
        prev.content = [{ type: 'text', text: prev.content }, ...block]
      } else {
        prev.content = [...block]
      }
      return
    }
    turns.push({ role, content: [...block] })
  }

  type PendingAssistant =
    | {
        kind: 'tool_calls'
        id: string
        blocks: Array<{ type: 'tool_use'; id: string; name: string; input: Record<string, unknown> }>
      }
    | {
        kind: 'tool_result'
        toolUseId: string
        content: string
      }

  const pendingToolBlocks: PendingAssistant[] = []
  const toolNameByCallId = new Map<string, string>()

  const flushPending = (): void => {
    if (pendingToolBlocks.length === 0) return
    const assistantBlocks: Array<Record<string, unknown>> = []
    const toolResults: Array<Record<string, unknown>> = []
    for (const item of pendingToolBlocks) {
      if (item.kind === 'tool_calls') {
        assistantBlocks.push(...item.blocks)
      } else {
        toolResults.push({
          type: 'tool_result',
          tool_use_id: item.toolUseId,
          content: item.content || '(empty)'
        })
      }
    }
    if (assistantBlocks.length > 0) {
      pushTurn('assistant', assistantBlocks)
    }
    if (toolResults.length > 0) {
      pushTurn('user', toolResults)
    }
    pendingToolBlocks.length = 0
  }

  for (const msg of rawMessages) {
    if (!msg || typeof msg !== 'object') continue
    const role = msg.role
    if (role === 'system') {
      const text = extractTextContent((msg as { content?: unknown }).content)
      if (text.trim()) systemParts.push(text)
      continue
    }

    if (role === 'tool') {
      const toolMsg = msg as { tool_call_id?: unknown; content?: unknown }
      const toolCallId = typeof toolMsg.tool_call_id === 'string' ? toolMsg.tool_call_id : ''
      const toolName = toolNameByCallId.get(toolCallId) ?? 'unknown_tool'
      const toolMsgName = typeof (toolMsg as { name?: unknown }).name === 'string'
        ? String((toolMsg as { name?: string }).name)
        : ''
      const resultContent = extractTextContent(toolMsg.content)
      pendingToolBlocks.push({
        kind: 'tool_result',
        toolUseId: toolCallId || `tool_result_${pendingToolBlocks.length + 1}`,
        content:
          toolName && !toolMsgName
            ? `[Tool ${toolName} result]: ${resultContent}`
            : resultContent
      })
      continue
    }

    if (pendingToolBlocks.length > 0) {
      flushPending()
    }

    if (role === 'user') {
      const text = extractTextContent((msg as { content?: unknown }).content)
      pushTurn('user', text)
      continue
    }

    if (role === 'assistant') {
      const asst = msg as {
        content?: unknown
        tool_calls?: Array<{
          id?: string
          function?: { name?: string; arguments?: string }
        }>
      }
      const text = extractTextContent(asst.content)
      const toolBlocks: Array<{ type: 'tool_use'; id: string; name: string; input: Record<string, unknown> }> = []
      if (text.trim()) {
        pushTurn('assistant', text)
      }
      if (Array.isArray(asst.tool_calls)) {
        asst.tool_calls.forEach((call, index) => {
          const id = call?.id || `call_${Date.now()}_${index}`
          const name = call?.function?.name ?? ''
          const rawArgs = normalizeToolArguments(call?.function?.arguments ?? '{}')
          let input: Record<string, unknown> = {}
          try {
            const parsed = JSON.parse(rawArgs)
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
              input = parsed as Record<string, unknown>
            }
          } catch {
            input = {}
          }
          if (name) {
            toolNameByCallId.set(id, name)
          }
          toolBlocks.push({ type: 'tool_use', id, name, input })
        })
      }
      if (toolBlocks.length > 0) {
        pendingToolBlocks.push({ kind: 'tool_calls', id: '', blocks: toolBlocks })
      }
    }
  }

  if (pendingToolBlocks.length > 0) {
    flushPending()
  }

  if (turns.length === 0) {
    turns.push({ role: 'user', content: 'Continue.' })
  } else if (turns[0].role !== 'user') {
    turns.unshift({ role: 'user', content: 'Continue.' })
  }

  const system = systemParts.join('\n\n').trim()
  return {
    system: system || undefined,
    messages: turns
  }
}

function mapAnthropicTools(tools: LlmToolDef[] | undefined): Array<Record<string, unknown>> | undefined {
  if (!tools || tools.length === 0) return undefined
  return tools.map((tool) => ({
    name: tool.function.name,
    description: tool.function.description,
    input_schema: tool.function.parameters
  }))
}

function parseRetryAfterMs(headerValue: string | null): number | undefined {
  if (!headerValue) return undefined
  const numeric = Number(headerValue)
  if (Number.isFinite(numeric) && numeric > 0) {
    return Math.min(numeric * 1000, 10_000)
  }
  const dateMs = Date.parse(headerValue)
  if (!Number.isNaN(dateMs)) {
    const diff = dateMs - Date.now()
    if (diff > 0) return Math.min(diff, 10_000)
  }
  return undefined
}

interface SseEvent {
  event?: string
  data: string
}

class SseParser {
  private buffer = ''
  private eventName?: string
  private dataLines: string[] = []

  push(chunk: string): SseEvent[] {
    const events: SseEvent[] = []
    let start = 0
    for (let i = 0; i < chunk.length; i++) {
      const ch = chunk[i]
      if (ch !== '\n' && ch !== '\r') continue
      const segment = this.buffer + chunk.slice(start, i)
      this.buffer = ''
      if (ch === '\r') {
        if (i + 1 < chunk.length) {
          if (chunk[i + 1] === '\n') i++
        } else {
          this.buffer = '\r'
          start = i + 1
          break
        }
      }
      start = i + 1
      this.processLine(segment, events)
    }
    this.buffer += chunk.slice(start)
    return events
  }

  flush(): SseEvent[] {
    const events: SseEvent[] = []
    if (this.buffer === '\r') {
      this.buffer = ''
      this.processLine('', events)
      return events
    }
    if (this.buffer.length > 0) {
      let line = this.buffer
      this.buffer = ''
      if (line.endsWith('\r')) {
        line = line.slice(0, -1)
      }
      this.processLine(line, events)
    }
    if (this.dataLines.length > 0 || this.eventName) {
      this.emit(events)
    }
    return events
  }

  private processLine(line: string, events: SseEvent[]): void {
    if (line === '') {
      this.emit(events)
      return
    }
    if (line.startsWith(':')) {
      return
    }
    const colon = line.indexOf(':')
    const field = colon === -1 ? line : line.slice(0, colon)
    let value = colon === -1 ? '' : line.slice(colon + 1)
    if (value.startsWith(' ')) value = value.slice(1)

    if (field === 'event') {
      this.eventName = value
    } else if (field === 'data') {
      this.dataLines.push(value)
    }
  }

  private emit(events: SseEvent[]): void {
    if (this.dataLines.length === 0 && !this.eventName) return
    const ev: SseEvent = {
      event: this.eventName,
      data: this.dataLines.join('\n')
    }
    this.eventName = undefined
    this.dataLines = []
    events.push(ev)
  }
}

interface AnthropicStreamBlock {
  type: 'text' | 'tool_use'
  id?: string
  name?: string
  initialInput?: Record<string, unknown>
  initialInputRaw?: string
  text?: string
  jsonChunks: string[]
}

interface AnthropicStreamResult {
  content: string
  toolCalls: { id: string; name: string; arguments: string }[]
}

function parseEventJson(ev: SseEvent): Record<string, unknown> | null {
  const raw = ev.data.trim()
  if (!raw || raw === '[DONE]') return null
  try {
    const parsed = JSON.parse(raw)
    if (parsed && typeof parsed === 'object') {
      return parsed as Record<string, unknown>
    }
    return null
  } catch (err) {
    throw new Error(
      `Failed to parse Anthropic stream event JSON: ${err instanceof Error ? err.message : String(err)}`
    )
  }
}

function processAnthropicEvent(
  ev: SseEvent,
  state: {
    content: string
    blocks: Map<number, AnthropicStreamBlock>
    errorMessage?: string
  },
  handlers: LlmCallHandlers
): void {
  const payload = parseEventJson(ev)
  if (!payload) return

  const explicitType = typeof ev.event === 'string' ? ev.event : undefined
  const payloadType = typeof payload.type === 'string' ? payload.type : undefined
  const type = payloadType ?? explicitType

  if (!type) {
    throw new Error('Malformed Anthropic stream event: missing event type.')
  }

  if (type === 'error') {
    const errorObj = payload.error
    let message = 'Anthropic stream error'
    if (errorObj && typeof errorObj === 'object') {
      const e = errorObj as { message?: unknown; type?: unknown }
      if (typeof e.message === 'string' && e.message.trim()) {
        message = e.message
      } else if (typeof e.type === 'string' && e.type.trim()) {
        message = e.type
      }
    } else if (typeof payload.message === 'string' && payload.message.trim()) {
      message = payload.message
    }
    throw new Error(message)
  }

  if (type === 'message_start') {
    return
  }

  if (type === 'content_block_start') {
    const index = typeof payload.index === 'number' ? payload.index : 0
    const blockPayload = payload.content_block as Record<string, unknown> | undefined
    if (!blockPayload || typeof blockPayload !== 'object') return
    const blockType = blockPayload.type === 'tool_use' ? 'tool_use' : 'text'
    const block: AnthropicStreamBlock = {
      type: blockType,
      jsonChunks: []
    }
    if (blockType === 'tool_use') {
      if (typeof blockPayload.id === 'string') block.id = blockPayload.id
      if (typeof blockPayload.name === 'string') block.name = blockPayload.name
      const input = blockPayload.input
      if (input && typeof input === 'object' && Object.keys(input as Record<string, unknown>).length > 0) {
        block.initialInput = input as Record<string, unknown>
        block.initialInputRaw = JSON.stringify(input)
      }
    } else if (typeof blockPayload.text === 'string' && blockPayload.text.length > 0) {
      block.text = blockPayload.text
      state.content += blockPayload.text
      handlers.onDelta?.(blockPayload.text)
    }
    state.blocks.set(index, block)
    return
  }

  if (type === 'content_block_delta') {
    const index = typeof payload.index === 'number' ? payload.index : 0
    const delta = payload.delta as Record<string, unknown> | undefined
    if (!delta || typeof delta !== 'object') return
    const deltaType = delta.type

    if (deltaType === 'text_delta') {
      const text = typeof delta.text === 'string' ? delta.text : ''
      if (text.length > 0) {
        state.content += text
        handlers.onDelta?.(text)
      }
      return
    }

    if (deltaType === 'input_json_delta') {
      const partial = typeof delta.partial_json === 'string' ? delta.partial_json : ''
      const existing = state.blocks.get(index) ?? {
        type: 'tool_use' as const,
        jsonChunks: []
      }
      if (!existing.id && typeof payload.id === 'string') existing.id = payload.id
      if (!existing.name && typeof payload.name === 'string') existing.name = payload.name
      existing.jsonChunks.push(partial)
      state.blocks.set(index, existing)
      return
    }
  }

  if (type === 'content_block_stop') {
    return
  }

  if (type === 'message_delta' || type === 'message_stop') {
    return
  }
}

function finalizeAnthropicResult(
  state: {
    content: string
    blocks: Map<number, AnthropicStreamBlock>
  }
): AnthropicStreamResult {
  const toolCalls: { id: string; name: string; arguments: string }[] = []
  const entries = [...state.blocks.entries()].sort((a, b) => a[0] - b[0])
  let toolIdx = 0
  for (const [, block] of entries) {
    if (block.type !== 'tool_use') continue
    const combined = block.jsonChunks.join('')
    let args = combined.trim()
    if (!args) {
      args = block.initialInputRaw ?? '{}'
    }
    toolCalls.push({
      id: block.id || `toolu_${Date.now()}_${toolIdx++}`,
      name: block.name || '',
      arguments: normalizeToolArguments(args)
    })
  }
  return { content: state.content, toolCalls }
}

function joinAnthropicUrl(baseUrl: string): string {
  const trimmed = baseUrl.replace(/\/+$/, '')
  if (trimmed.endsWith('/messages')) return trimmed
  return `${trimmed}/messages`
}

async function readErrorBody(res: Response): Promise<string> {
  try {
    const text = await res.text()
    if (!text) return res.statusText || `HTTP ${res.status}`
    try {
      const parsed = JSON.parse(text) as { error?: { message?: string }; message?: string }
      if (parsed?.error && typeof parsed.error.message === 'string') {
        return `${res.status} ${parsed.error.message}`
      }
      if (typeof parsed?.message === 'string') {
        return `${res.status} ${parsed.message}`
      }
    } catch {
      // Plain text body.
    }
    return `${res.status} ${text.slice(0, 500).trim()}`
  } catch {
    return `${res.status} ${res.statusText || 'Request failed'}`
  }
}

async function callAnthropicChat(
  messages: ChatCompletionMessageParam[],
  tools: LlmToolDef[] | undefined,
  handlers: LlmCallHandlers,
  apiKey: string,
  settings: { baseUrl: string; model: string }
): Promise<LlmResult> {
  const prepared = prepareAnthropicRequest(messages)
  const endpoint = joinAnthropicUrl(settings.baseUrl)
  const mappedTools = mapAnthropicTools(tools)
  const attempts = [0, 1000, 3000]
  let lastError: unknown = null
  let lastAnthropicError: AnthropicHttpError | null = null

  for (let i = 0; i < attempts.length; i++) {
    if (handlers.signal?.aborted) throw new Error('Cancelled')
    if (i > 0) {
      const hasRetryAfter = lastAnthropicError?.retryAfterMs !== undefined
      const delayMs = hasRetryAfter
        ? attempts[i]
        : i === 1
          ? 1000
          : 3000
      try {
        await sleep(delayMs, handlers.signal)
      } catch {
        throw new Error('Cancelled')
      }
    }

    const controller = new AbortController()
    const onExternalAbort = (): void => controller.abort()
    if (handlers.signal) {
      if (handlers.signal.aborted) {
        controller.abort()
      } else {
        handlers.signal.addEventListener('abort', onExternalAbort, { once: true })
      }
    }

    let reader: ReadableStreamDefaultReader<Uint8Array> | null = null
    let response: Response | null = null

    try {
      const body: Record<string, unknown> = {
        model: settings.model,
        max_tokens: ANTHROPIC_MAX_TOKENS,
        stream: true,
        messages: prepared.messages
      }
      if (prepared.system) {
        body.system = prepared.system
      }
      if (mappedTools && mappedTools.length > 0) {
        body.tools = mappedTools
      }

      response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
          'content-type': 'application/json',
          accept: 'text/event-stream'
        },
        body: JSON.stringify(body),
        signal: controller.signal
      })

      if (!response.ok) {
        const message = await readErrorBody(response)
        const retryAfterMs = parseRetryAfterMs(response.headers.get('retry-after'))
        throw new AnthropicHttpError(response.status, `Anthropic API error (${message})`, retryAfterMs)
      }

      if (!response.body) {
        throw new Error('Anthropic API error: empty response body.')
      }

      const state = {
        content: '',
        blocks: new Map<number, AnthropicStreamBlock>()
      }
      const parser = new SseParser()
      const decoder = new TextDecoder('utf-8')
      reader = response.body.getReader()

      while (true) {
        if (handlers.signal?.aborted || controller.signal.aborted) {
          throw new Error('Cancelled')
        }
        const { value, done } = await reader.read()
        if (done) break
        if (!value || value.length === 0) continue
        const chunk = decoder.decode(value, { stream: true })
        const events = parser.push(chunk)
        for (const ev of events) {
          if (handlers.signal?.aborted || controller.signal.aborted) {
            throw new Error('Cancelled')
          }
          processAnthropicEvent(ev, state, handlers)
        }
      }

      const tail = decoder.decode()
      if (tail) {
        for (const ev of parser.push(tail)) {
          processAnthropicEvent(ev, state, handlers)
        }
      }
      for (const ev of parser.flush()) {
        processAnthropicEvent(ev, state, handlers)
      }

      if (handlers.signal?.aborted || controller.signal.aborted) {
        throw new Error('Cancelled')
      }

      return finalizeAnthropicResult(state)
    } catch (err) {
      lastError = err
      lastAnthropicError = err instanceof AnthropicHttpError ? err : null
      if (handlers.signal?.aborted || controller.signal.aborted || isCancelledError(err)) {
        throw new Error('Cancelled')
      }
      if (!isRetryable(err) || i === attempts.length - 1) {
        throw err instanceof Error ? err : new Error(String(err))
      }
    } finally {
      if (reader) {
        try {
          await reader.cancel()
        } catch {
          // Reader may already be closed or aborted.
        }
      }
      if (response?.body && !response.bodyUsed) {
        try {
          await response.body.cancel()
        } catch {
          // Stream may already be locked/cancelled.
        }
      }
      if (handlers.signal) {
        handlers.signal.removeEventListener('abort', onExternalAbort)
      }
    }
  }

  throw lastError instanceof Error ? lastError : new Error(String(lastError))
}

export async function callChat(
  messages: ChatCompletionMessageParam[],
  tools: LlmToolDef[] | undefined,
  handlers: LlmCallHandlers = {}
): Promise<LlmResult> {
  const apiKey = getApiKey()
  if (!apiKey) {
    throw new Error('No API key configured. Open Settings and enter your API key.')
  }
  const settings = getSettingsView()

  if (settings.provider === 'anthropic') {
    return callAnthropicChat(messages, tools, handlers, apiKey, settings)
  }

  const client = new OpenAI({
    apiKey,
    baseURL: settings.baseUrl,
    maxRetries: 0
  })

  const attempts = [0, 1000, 3000]
  let lastError: unknown = null

  for (let i = 0; i < attempts.length; i++) {
    if (i > 0) {
      try {
        await sleep(attempts[i], handlers.signal)
      } catch {
        throw new Error('Cancelled')
      }
    }
    try {
      const body: Record<string, unknown> = {
        model: settings.model,
        messages,
        stream: true,
        thinking: { type: 'disabled' }
      }
      if (tools && tools.length > 0) {
        body.tools = tools
      }
      const stream = await client.chat.completions.create(
        body as unknown as Parameters<typeof client.chat.completions.create>[0],
        { signal: handlers.signal }
      )

      let content = ''
      const toolCallsByIndex = new Map<number, { id: string; name: string; arguments: string }>()

      for await (const chunk of stream as AsyncIterable<{
        choices?: Array<{
          delta?: {
            content?: string | null
            tool_calls?: Array<{
              index?: number
              id?: string
              function?: { name?: string; arguments?: string }
            }>
          }
        }>
      }>) {
        if (handlers.signal?.aborted) {
          throw new Error('Cancelled')
        }
        const delta = chunk.choices?.[0]?.delta
        if (!delta) continue
        if (typeof delta.content === 'string' && delta.content.length > 0) {
          content += delta.content
          handlers.onDelta?.(delta.content)
        }
        if (Array.isArray(delta.tool_calls)) {
          for (const tc of delta.tool_calls) {
            const idx = typeof tc.index === 'number' ? tc.index : 0
            const existing = toolCallsByIndex.get(idx) ?? { id: '', name: '', arguments: '' }
            if (tc.id) existing.id = tc.id
            if (tc.function?.name) existing.name += tc.function.name
            if (tc.function?.arguments) existing.arguments += tc.function.arguments
            toolCallsByIndex.set(idx, existing)
          }
        }
      }

      const toolCalls = [...toolCallsByIndex.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([, v], i) => ({
          id: v.id || `call_${Date.now()}_${i}`,
          name: v.name,
          arguments: v.arguments
        }))
      return { content, toolCalls }
    } catch (err) {
      lastError = err
      if (handlers.signal?.aborted) throw new Error('Cancelled')
      if (!isRetryable(err) || i === attempts.length - 1) {
        throw err instanceof Error ? err : new Error(String(err))
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError))
}
