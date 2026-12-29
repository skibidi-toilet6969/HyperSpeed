import { useEffect, useState, type JSX, type FormEvent } from 'react'
import {
  DEFAULT_ANTHROPIC_BASE_URL,
  DEFAULT_BASE_URL,
  DEFAULT_MODEL,
  type Provider,
  type SettingsInput,
  type SettingsView
} from '../../shared/types'

interface SettingsProps {
  settings: SettingsView
  onSaved(settings: SettingsView): void
  onClose(): void
}

function Settings({ settings, onSaved, onClose }: SettingsProps): JSX.Element {
  const [provider, setProvider] = useState<Provider>(settings.provider)
  const [baseUrl, setBaseUrl] = useState(settings.baseUrl)
  const [model, setModel] = useState(settings.model)
  const [apiKey, setApiKey] = useState('')
  const [clearKey, setClearKey] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const changeProvider = (next: Provider): void => {
    setProvider(next)
    const trimmed = baseUrl.trim()
    if (next === 'anthropic' && (!trimmed || trimmed === DEFAULT_BASE_URL)) {
      setBaseUrl(DEFAULT_ANTHROPIC_BASE_URL)
    } else if (next === 'openai' && trimmed === DEFAULT_ANTHROPIC_BASE_URL) {
      setBaseUrl(DEFAULT_BASE_URL)
    }
  }

  const submit = async (e: FormEvent): Promise<void> => {
    e.preventDefault()
    setSaving(true)
    setError(null)
    try {
      const defaultUrl = provider === 'anthropic' ? DEFAULT_ANTHROPIC_BASE_URL : DEFAULT_BASE_URL
      const input: SettingsInput = {
        provider,
        baseUrl: baseUrl.trim() || defaultUrl,
        model: model.trim() || DEFAULT_MODEL
      }
      if (clearKey) {
        input.clearApiKey = true
      } else if (apiKey.trim()) {
        input.apiKey = apiKey.trim()
      }
      const view = await window.api.saveSettings(input)
      onSaved(view)
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  const keyStatus = settings.hasApiKey
    ? settings.keyStorage === 'encrypted'
      ? 'API key saved (encrypted with safeStorage)'
      : settings.keyStorage === 'memory'
        ? 'API key saved in memory only (safeStorage unavailable)'
        : 'API key saved'
    : 'No API key set'

  return (
    <div className="modal-backdrop" onClick={onClose} role="presentation">
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <h2 id="settings-title">Settings</h2>
          <button type="button" className="modal-close" onClick={onClose} aria-label="Close settings">
            ×
          </button>
        </div>
        <form className="modal-body" onSubmit={(e) => void submit(e)}>
          <label className="field">
            <span className="field-label">API Format</span>
            <select
              className="field-input"
              value={provider}
              onChange={(e) => changeProvider(e.target.value as Provider)}
            >
              <option value="openai">OpenAI-compatible (Chat Completions)</option>
              <option value="anthropic">Anthropic-compatible (Messages)</option>
            </select>
          </label>

          <label className="field">
            <span className="field-label">API Key</span>
            <input
              type="password"
              className="field-input"
              value={apiKey}
              onChange={(e) => {
                setApiKey(e.target.value)
                if (e.target.value) setClearKey(false)
              }}
              placeholder={settings.hasApiKey ? 'Leave blank to keep current key' : 'Enter API key'}
              autoComplete="off"
              spellCheck={false}
            />
            <span className="field-hint">{keyStatus}</span>
          </label>

          {settings.hasApiKey && (
            <label className="field-check">
              <input
                type="checkbox"
                checked={clearKey}
                onChange={(e) => setClearKey(e.target.checked)}
              />
              <span>Clear stored API key</span>
            </label>
          )}

          <label className="field">
            <span className="field-label">Base URL</span>
            <input
              type="text"
              className="field-input"
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              placeholder={provider === 'anthropic' ? DEFAULT_ANTHROPIC_BASE_URL : DEFAULT_BASE_URL}
              spellCheck={false}
            />
          </label>

          <label className="field">
            <span className="field-label">Model</span>
            <input
              type="text"
              className="field-input"
              value={model}
              onChange={(e) => setModel(e.target.value)}
              placeholder={DEFAULT_MODEL}
              spellCheck={false}
            />
          </label>

          {error && <div className="modal-error">{error}</div>}

          <div className="modal-actions">
            <button type="button" className="btn-secondary" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn-primary" disabled={saving}>
              {saving ? 'Saving…' : 'Save'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

export default Settings
