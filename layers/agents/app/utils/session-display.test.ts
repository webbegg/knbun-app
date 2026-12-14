import { describe, expect, it } from 'vitest'
import { SESSION_STATE_DISPLAY, sessionStateDisplay } from './session-display'

describe('sessionStateDisplay', () => {
  it('shows a knbun chat between runs as waiting for you, not working', () => {
    expect(sessionStateDisplay({ tool: 'knbun', state: 'active', running: false })).toMatchObject({ label: 'Your turn' })
    expect(sessionStateDisplay({ tool: 'knbun', state: 'pending', running: false })).toMatchObject({ label: 'Your turn' })
  })

  it('keeps the state display while knbun runs, and for external tools', () => {
    expect(sessionStateDisplay({ tool: 'knbun', state: 'active', running: true })).toBe(SESSION_STATE_DISPLAY.active)
    expect(sessionStateDisplay({ tool: 'claude-code', state: 'active', running: false })).toBe(SESSION_STATE_DISPLAY.active)
    expect(sessionStateDisplay({ tool: 'knbun', state: 'complete', running: false })).toBe(SESSION_STATE_DISPLAY.complete)
  })
})
