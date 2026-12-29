import { app, safeStorage } from 'electron'
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'fs'
import { join, dirname } from 'path'
import {
  DEFAULT_BASE_URL,
  DEFAULT_MODEL,
  DEFAULT_PROVIDER,
  type Provider,
  type SettingsInput,
  type SettingsView,
  type KeyStorage
} from '../shared/types'

interface StoredSettings {
  provider: Provider
  baseUrl: string
  model: string
  apiKeyEncrypted?: string
  apiKeyPlain?: string
}

function normalizeProvider(value: unknown, fallback: Provider = DEFAULT_PROVIDER): Provider {
  if (value === 'openai' || value === 'anthropic') return value
  return fallback
}

let memoryApiKey: string | null = null
let memoryKeyStorage: KeyStorage = 'none'

function settingsPath(): string {
  return join(app.getPath('userData'), 'settings.json')
}

function readStored(): StoredSettings {
  const p = settingsPath()
  if (!existsSync(p)) {
    return { provider: DEFAULT_PROVIDER, baseUrl: DEFAULT_BASE_URL, model: DEFAULT_MODEL }
  }
  try {
    const raw = JSON.parse(readFileSync(p, 'utf8')) as Partial<StoredSettings>
    return {
      provider: normalizeProvider(raw.provider),
      baseUrl: typeof raw.baseUrl === 'string' && raw.baseUrl.trim() ? raw.baseUrl.trim() : DEFAULT_BASE_URL,
      model: typeof raw.model === 'string' && raw.model.trim() ? raw.model.trim() : DEFAULT_MODEL,
      apiKeyEncrypted: typeof raw.apiKeyEncrypted === 'string' ? raw.apiKeyEncrypted : undefined,
      apiKeyPlain: typeof raw.apiKeyPlain === 'string' ? raw.apiKeyPlain : undefined
    }
  } catch {
    return { provider: DEFAULT_PROVIDER, baseUrl: DEFAULT_BASE_URL, model: DEFAULT_MODEL }
  }
}

function writeStored(data: StoredSettings): void {
  const p = settingsPath()
  mkdirSync(dirname(p), { recursive: true })
  writeFileSync(p, JSON.stringify(data, null, 2), 'utf8')
}

export function getApiKey(): string | null {
  if (memoryApiKey) return memoryApiKey
  const stored = readStored()
  if (stored.apiKeyEncrypted) {
    try {
      if (safeStorage.isEncryptionAvailable()) {
        const key = safeStorage.decryptString(Buffer.from(stored.apiKeyEncrypted, 'base64'))
        return key || null
      }
    } catch {
      return null
    }
  }
  if (stored.apiKeyPlain) {
    return stored.apiKeyPlain
  }
  return null
}

export function getSettingsView(): SettingsView {
  const stored = readStored()
  const key = getApiKey()
  let keyStorage: KeyStorage = 'none'
  if (key) {
    if (memoryApiKey) {
      keyStorage = memoryKeyStorage
    } else if (stored.apiKeyEncrypted && safeStorage.isEncryptionAvailable()) {
      keyStorage = 'encrypted'
    } else if (stored.apiKeyPlain) {
      keyStorage = 'memory'
    }
  }
  return {
    provider: stored.provider,
    baseUrl: stored.baseUrl,
    model: stored.model,
    hasApiKey: Boolean(key),
    keyStorage
  }
}

export function saveSettings(input: SettingsInput): SettingsView {
  const prev = readStored()
  const next: StoredSettings = {
    provider: normalizeProvider(input.provider, prev.provider),
    baseUrl: input.baseUrl.trim() || DEFAULT_BASE_URL,
    model: input.model.trim() || DEFAULT_MODEL,
    apiKeyEncrypted: prev.apiKeyEncrypted,
    apiKeyPlain: prev.apiKeyPlain
  }

  if (input.clearApiKey) {
    memoryApiKey = null
    memoryKeyStorage = 'none'
    next.apiKeyEncrypted = undefined
    next.apiKeyPlain = undefined
  } else if (typeof input.apiKey === 'string' && input.apiKey.trim() !== '') {
    const key = input.apiKey.trim()
    if (safeStorage.isEncryptionAvailable()) {
      next.apiKeyEncrypted = safeStorage.encryptString(key).toString('base64')
      next.apiKeyPlain = undefined
      memoryApiKey = null
      memoryKeyStorage = 'none'
    } else {
      // Keep it in memory only when safeStorage is unavailable.
      memoryApiKey = key
      memoryKeyStorage = 'memory'
      next.apiKeyEncrypted = undefined
      next.apiKeyPlain = undefined
    }
  }

  writeStored(next)
  return getSettingsView()
}
