import { useEffect, useRef, useState, type JSX, type KeyboardEvent } from 'react'
import type { AgentMode, PermissionMode } from '../../shared/types'
import { LockIcon, SendIcon, StopIcon } from './icons'

const LINE_HEIGHT = 20
const MAX_LINES = 8
const MAX_HEIGHT = LINE_HEIGHT * MAX_LINES + 8

interface ComposerProps {
  mode: AgentMode
  modeLocked: boolean
  permissionMode: PermissionMode
  model: string
  running: boolean
  busy: boolean
  disabled: boolean
  onModeChange(mode: AgentMode): void
  onPermissionModeChange(mode: PermissionMode): void
  onSend(text: string): void
  onStop(): void
}

function Composer({
  mode,
  modeLocked,
  permissionMode,
  model,
  running,
  busy,
  disabled,
  onModeChange,
  onPermissionModeChange,
  onSend,
  onStop
}: ComposerProps): JSX.Element {
  const [text, setText] = useState('')
  const taRef = useRef<HTMLTextAreaElement>(null)

  const resize = (): void => {
    const el = taRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = Math.min(el.scrollHeight, MAX_HEIGHT) + 'px'
    el.style.overflowY = el.scrollHeight > MAX_HEIGHT ? 'auto' : 'hidden'
  }

  useEffect(() => {
    resize()
  }, [text])

  const canSend = text.trim().length > 0 && !disabled && !busy && !running

  const submit = (): void => {
    if (!canSend) return
    const value = text.trim()
    onSend(value)
    setText('')
  }

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (e.key === 'Enter' && !e.shiftKey) {
      if (e.nativeEvent.isComposing) return
      e.preventDefault()
      submit()
    }
  }

  const placeholder = disabled
    ? 'Open a folder to start building'
    : mode === 'quest'
      ? 'Describe a goal for Quest mode'
      : 'Describe what you want to build'

  return (
    <div className="composer-wrap">
      <div className={'composer' + (disabled ? ' composer-disabled' : '')}>
        <textarea
          ref={taRef}
          className="composer-input"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder={placeholder}
          rows={1}
          disabled={disabled}
          spellCheck={false}
        />
        <div className="composer-row">
          <div
            className={'mode-switch' + (modeLocked ? ' mode-switch-locked' : '')}
            role="group"
            aria-label="Agent mode"
          >
            <button
              type="button"
              className={'mode-btn' + (mode === 'agent' ? ' mode-btn-active' : '')}
              onClick={() => onModeChange('agent')}
              disabled={modeLocked || running}
              aria-pressed={mode === 'agent'}
            >
              Agent
            </button>
            <button
              type="button"
              className={'mode-btn' + (mode === 'quest' ? ' mode-btn-active' : '')}
              onClick={() => onModeChange('quest')}
              disabled={modeLocked || running}
              aria-pressed={mode === 'quest'}
            >
              Quest
            </button>
            {modeLocked && <LockIcon width={12} height={12} className="mode-lock" />}
          </div>

          <div className="permission-switch" role="group" aria-label="Permission mode">
            <button
              type="button"
              className={
                'permission-btn permission-btn-full' +
                (permissionMode === 'full' ? ' permission-btn-active' : '')
              }
              onClick={() => onPermissionModeChange('full')}
              disabled={running}
              aria-pressed={permissionMode === 'full'}
            >
              Full
            </button>
            <button
              type="button"
              className={
                'permission-btn' + (permissionMode === 'review' ? ' permission-btn-active' : '')
              }
              onClick={() => onPermissionModeChange('review')}
              disabled={running}
              aria-pressed={permissionMode === 'review'}
            >
              Review
            </button>
          </div>

          <span className="composer-model" title={model}>
            {model}
          </span>

          <div className="header-spacer" />

          {running ? (
            <button type="button" className="btn-stop" onClick={onStop}>
              <StopIcon width={14} height={14} />
              <span>Stop</span>
            </button>
          ) : (
            <button
              type="button"
              className="btn-send"
              onClick={submit}
              disabled={!canSend}
              title="Send (Enter)"
            >
              <span>Send</span>
              <SendIcon width={14} height={14} />
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

export default Composer
