import { describe, expect, it } from 'vitest'
import { effectiveSessionState, nextSessionState, SESSION_STATES, STALE_IDLE_MS, STALE_PENDING_MS } from './sessions'
import type { SessionEvent, SessionState } from './sessions'

const events: SessionEvent[] = [
  { type: 'tokenUsed' },
  { type: 'activity', kind: 'thought' },
  { type: 'activity', kind: 'action' },
  { type: 'activity', kind: 'elicitation' },
  { type: 'activity', kind: 'response' },
  { type: 'activity', kind: 'error' },
  { type: 'complete', outcome: 'success' },
  { type: 'complete', outcome: 'failed' },
  { type: 'revoke', reason: 'Revoked by Ana' }
]

const label = (event: SessionEvent) => event.type === 'activity' ? `activity(${event.kind})` : event.type

/** Every (state, event) pair and what it gives; null means the event is refused. */
const expected: Record<SessionState, (event: SessionEvent) => SessionState | null> = {
  pending: e => e.type === 'tokenUsed' ? 'active' : open(e),
  active: e => e.type === 'tokenUsed' ? 'active' : open(e),
  awaitingInput: e => e.type === 'tokenUsed' ? 'awaitingInput' : open(e),
  complete: () => null,
  error: () => null,
  stale: () => null
}
function open(e: SessionEvent): SessionState {
  switch (e.type) {
    case 'activity':
      return e.kind === 'elicitation' ? 'awaitingInput' : 'active'
    case 'complete':
      return 'complete'
    case 'revoke':
      return 'error'
    case 'tokenUsed':
      return 'active'
  }
}

describe('nextSessionState (S2)', () => {
  for (const state of SESSION_STATES) {
    for (const event of events) {
      it(`${state} + ${label(event)} → ${expected[state](event) ?? 'refused'}`, () => {
        expect(nextSessionState(state, event)).toBe(expected[state](event))
      })
    }
  }

  it('keeps a session awaiting input until an activity, whatever else is called', () => {
    let state: SessionState = nextSessionState('active', { type: 'activity', kind: 'elicitation' })!
    state = nextSessionState(state, { type: 'tokenUsed' })!
    expect(state).toBe('awaitingInput')
    expect(nextSessionState(state, { type: 'activity', kind: 'response' })).toBe('active')
  })
})

describe('effectiveSessionState (S2)', () => {
  const at = Date.UTC(2026, 11, 13, 9)
  const session = (state: SessionState, idleMs: number, expiresInMs = 12 * 3_600_000) => ({ state, lastCallAt: at - idleMs, expiresAt: at + expiresInMs })

  it('reads a pending session stale after an hour without a call', () => {
    expect(effectiveSessionState(session('pending', STALE_PENDING_MS - 1), at)).toBe('pending')
    expect(effectiveSessionState(session('pending', STALE_PENDING_MS), at)).toBe('stale')
  })

  it('reads an active or awaiting session stale after four idle hours', () => {
    for (const state of ['active', 'awaitingInput'] as const) {
      expect(effectiveSessionState(session(state, STALE_IDLE_MS - 1), at)).toBe(state)
      expect(effectiveSessionState(session(state, STALE_IDLE_MS), at)).toBe('stale')
    }
  })

  it('reads a session stale once its token has expired', () => {
    expect(effectiveSessionState(session('active', 0, 0), at)).toBe('stale')
    expect(effectiveSessionState(session('active', 0, 1), at)).toBe('active')
  })

  it('leaves final states as they are', () => {
    for (const state of ['complete', 'error', 'stale'] as const) {
      expect(effectiveSessionState(session(state, 10 * STALE_IDLE_MS, -1), at)).toBe(state)
    }
  })
})
