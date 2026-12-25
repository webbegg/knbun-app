import { describe, expect, it } from 'vitest'
import { ACTIVITY_KINDS, AGENT_ACTIVITY_KINDS, CODING_SESSION_TOOLS, effectiveSessionState, EVALUATION_SESSION_TOOLS, EXTERNAL_SESSION_TOOLS, nextSessionState, RESEARCH_SESSION_TOOLS, SERVER_SESSION_TOOLS, serverSessionTools, SESSION_KINDS, SESSION_STATES, SESSION_TOOLS, STALE_IDLE_MS, STALE_PENDING_MS } from './sessions'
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
    default:
      throw new Error(`not an M2 event: ${e.type}`)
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

describe('nextSessionState: server-session runs (M3 S4)', () => {
  const runEvents: SessionEvent[] = [
    { type: 'runStarted' },
    { type: 'runEnded', kind: 'chat', outcome: 'success' },
    { type: 'runEnded', kind: 'chat', outcome: 'failed' },
    { type: 'runEnded', kind: 'research', outcome: 'success' },
    { type: 'runEnded', kind: 'research', outcome: 'failed' },
    { type: 'runEnded', kind: 'evaluation', outcome: 'success' },
    { type: 'runEnded', kind: 'evaluation', outcome: 'failed' }
  ]
  const runLabel = (e: SessionEvent) => e.type === 'runEnded' ? `runEnded(${e.kind}, ${e.outcome})` : e.type

  /** Every (state, run event) pair; null is refused (pending never ran) or a no-op on a final session. */
  const runExpected: Record<SessionState, (e: SessionEvent) => SessionState | null> = {
    pending: e => e.type === 'runStarted' ? 'active' : null,
    active: e => e.type === 'runStarted' ? 'active' : ended('active', e),
    awaitingInput: e => e.type === 'runStarted' ? 'active' : ended('awaitingInput', e),
    complete: () => null,
    error: () => null,
    stale: () => null
  }
  function ended(state: SessionState, e: SessionEvent): SessionState {
    if (e.type !== 'runEnded') throw new Error('unexpected')
    // A chat and an idea's evaluation (M4 S4) stay open across runs; research ends with its run.
    if (e.kind === 'chat' || e.kind === 'evaluation') return state
    return e.outcome === 'success' ? 'complete' : 'error'
  }

  for (const state of SESSION_STATES) {
    for (const event of runEvents) {
      it(`${state} + ${runLabel(event)} → ${runExpected[state](event) ?? 'refused'}`, () => {
        expect(nextSessionState(state, event)).toBe(runExpected[state](event))
      })
    }
  }

  it('takes a person\'s prompt as an activity that answers an awaiting session', () => {
    expect(nextSessionState('awaitingInput', { type: 'activity', kind: 'prompt' })).toBe('active')
  })
})

describe('effectiveSessionState: server sessions (M3 S4)', () => {
  it('never reads a knbun session stale, however idle or past its expiry', () => {
    const at = Date.UTC(2026, 11, 13, 9)
    for (const state of ['pending', 'active', 'awaitingInput'] as const) {
      expect(effectiveSessionState({ state, tool: 'knbun', lastCallAt: at - 100 * STALE_IDLE_MS, expiresAt: at - 1 }, at)).toBe(state)
      expect(effectiveSessionState({ state, tool: 'claude-code', lastCallAt: at - 100 * STALE_IDLE_MS, expiresAt: at - 1 }, at)).toBe('stale')
    }
  })
})

describe('activity and tool lists (M3 S4)', () => {
  it('keeps prompt out of what an agent may post, and knbun out of the external tools', () => {
    expect(ACTIVITY_KINDS).toContain('prompt')
    expect(AGENT_ACTIVITY_KINDS).not.toContain('prompt')
    expect([...AGENT_ACTIVITY_KINDS, 'prompt'].sort()).toEqual([...ACTIVITY_KINDS].sort())
    expect(SESSION_TOOLS).toContain('knbun')
    expect(EXTERNAL_SESSION_TOOLS).toEqual(['claude-code', 'codex'])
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

describe('the evaluation kind (M4 S4, D23)', () => {
  it('is a session kind whose tools are M3\'s plus the idea tools, and never capture_idea', () => {
    expect(SESSION_KINDS).toContain('evaluation')
    expect(EVALUATION_SESSION_TOOLS).toEqual([...SERVER_SESSION_TOOLS, 'search_ideas', 'submit_proposals', 'revise_proposal', 'settle_proposal'])
    expect(EVALUATION_SESSION_TOOLS).not.toContain('capture_idea')
    expect(serverSessionTools('evaluation')).toBe(EVALUATION_SESSION_TOOLS)
    expect(serverSessionTools('chat')).toBe(SERVER_SESSION_TOOLS)
    // A research session also proposes issue descriptions (M5 S5).
    expect(serverSessionTools('research')).toBe(RESEARCH_SESSION_TOOLS)
    expect(RESEARCH_SESSION_TOOLS).toEqual([...SERVER_SESSION_TOOLS, 'propose_description'])
  })

  it('stays open after a run, whatever its outcome, and is never stale by the clock', () => {
    for (const state of ['active', 'awaitingInput'] as const) {
      for (const outcome of ['success', 'failed'] as const) {
        expect(nextSessionState(state, { type: 'runEnded', kind: 'evaluation', outcome })).toBe(state)
      }
    }
    expect(effectiveSessionState({ state: 'active', tool: 'knbun', lastCallAt: 0, expiresAt: 1 }, 10 * STALE_IDLE_MS)).toBe('active')
  })
})

describe('the coding kind (M6 S1, S3)', () => {
  it('is a session kind whose knbun tools are M3\'s without create_doc and add_card', () => {
    expect(SESSION_KINDS).toContain('coding')
    expect([...CODING_SESSION_TOOLS]).toEqual(SERVER_SESSION_TOOLS.filter(name => name !== 'create_doc' && name !== 'add_card'))
    expect(CODING_SESSION_TOOLS).toContain('read_board')
    expect(CODING_SESSION_TOOLS).toContain('post_session_activity')
    expect(CODING_SESSION_TOOLS).toContain('attach_artifact')
    expect(serverSessionTools('coding')).toBe(CODING_SESSION_TOOLS)
  })

  it('stays open after a run, whatever its outcome (Discard or Open PR ends it)', () => {
    for (const state of ['active', 'awaitingInput'] as const) {
      for (const outcome of ['success', 'failed'] as const) {
        expect(nextSessionState(state, { type: 'runEnded', kind: 'coding', outcome })).toBe(state)
      }
    }
  })
})
