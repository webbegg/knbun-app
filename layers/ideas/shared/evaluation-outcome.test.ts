import { describe, expect, it } from 'vitest'
import type { SessionState } from '#layers/agents/shared/sessions'
import { IDEA_STATES } from './ideas'
import type { IdeaState } from './ideas'
import { evaluationOutcome, RETRY_AFTER_FAILURE_MS, resolveRetryAt } from './evaluation-outcome'
import type { EvaluationEvent, EvaluationOutcome, RetryAt } from './evaluation-outcome'

// Every row of the `## Evaluation lifecycle` table (M4 S4), in its order, then every other
// (idea state, event) pair, which changes nothing.

const MIN = 60_000
const stopped = { type: 'evaluationStopped' } as const

const outcome = (overrides: Partial<EvaluationOutcome>): EvaluationOutcome => ({
  session: 'none',
  stopRunning: false,
  idea: null,
  note: null,
  retryAt: null,
  clearReplyTo: false,
  replyNoChange: null,
  ...overrides
})

const runEnded = (o: Extract<EvaluationEvent, { type: 'runEnded' }>['outcome'], sessionState: SessionState = 'active', replyTo: string | null = null): EvaluationEvent =>
  ({ type: 'runEnded', outcome: o, sessionState, replyTo })

const in10: RetryAt = { after: RETRY_AFTER_FAILURE_MS }

interface Row { name: string, state: IdeaState, event: EvaluationEvent, expected: EvaluationOutcome }

const rows: Row[] = [
  // evaluating
  { name: 'startFailed AgentBusy', state: 'evaluating', event: { type: 'startFailed', failure: 'AgentBusy' },
    expected: outcome({ idea: stopped, note: 'Waiting for a free agent slot', retryAt: in10 }) },
  { name: 'startFailed AgentBudgetReached', state: 'evaluating', event: { type: 'startFailed', failure: 'AgentBudgetReached' },
    expected: outcome({ idea: stopped, note: 'Daily agent budget reached; tries again after midnight UTC', retryAt: 'nextUtcMidnight' }) },
  { name: 'startFailed AgentNotConfigured', state: 'evaluating', event: { type: 'startFailed', failure: 'AgentNotConfigured' },
    expected: outcome({ idea: stopped, note: 'The built-in agent is not set up', retryAt: null }) },
  { name: 'startFailed AgentSecretMissing', state: 'evaluating', event: { type: 'startFailed', failure: 'AgentSecretMissing' },
    expected: outcome({ idea: stopped, note: 'The built-in agent is not set up', retryAt: null }) },
  { name: 'startFailed other', state: 'evaluating', event: { type: 'startFailed', failure: 'other', reason: 'the database is busy' },
    expected: outcome({ session: 'error', idea: stopped, note: 'Evaluation could not start: the database is busy', retryAt: in10 }) },
  { name: 'run ends awaitingInput after success', state: 'evaluating', event: runEnded({ type: 'success' }, 'awaitingInput'),
    expected: outcome({ session: 'open' }) },
  { name: 'run ends awaitingInput after an error', state: 'evaluating', event: runEnded({ type: 'error', reason: 'Stopped at the turn limit (30 turns)' }, 'awaitingInput'),
    expected: outcome({ session: 'open' }) },
  { name: 'run ends awaitingInput after a timeout', state: 'evaluating', event: runEnded({ type: 'aborted', by: 'timeout' }, 'awaitingInput'),
    expected: outcome({ session: 'open' }) },
  { name: 'run ends awaitingInput after a Stop', state: 'evaluating', event: runEnded({ type: 'aborted', by: 'stop', actorName: 'Ana' }, 'awaitingInput'),
    expected: outcome({ session: 'open' }) },
  { name: 'run ends with success and no proposals', state: 'evaluating', event: runEnded({ type: 'success' }),
    expected: outcome({ session: 'error', idea: stopped, note: 'Evaluation ended without proposals', retryAt: null }) },
  { name: 'run ends with an error', state: 'evaluating', event: runEnded({ type: 'error', reason: 'Stopped at the turn limit (30 turns)' }),
    expected: outcome({ session: 'error', idea: stopped, note: 'Stopped at the turn limit (30 turns)', retryAt: null }) },
  { name: 'run ends aborted by stop', state: 'evaluating', event: runEnded({ type: 'aborted', by: 'stop', actorName: 'Ana' }),
    expected: outcome({ session: 'error', idea: stopped, note: 'Evaluation stopped by Ana', retryAt: null }) },
  { name: 'run ends aborted by revoke', state: 'evaluating', event: runEnded({ type: 'aborted', by: 'revoke', actorName: 'Ana' }, 'error'),
    expected: outcome({ session: 'revoked', idea: stopped, note: 'Evaluation stopped by Ana', retryAt: null }) },
  { name: 'revoked while idle', state: 'evaluating', event: { type: 'revokedIdle', actorName: 'Ana' },
    expected: outcome({ session: 'revoked', idea: stopped, note: 'Evaluation stopped by Ana', retryAt: null }) },
  { name: 'run ends aborted by timeout', state: 'evaluating', event: runEnded({ type: 'aborted', by: 'timeout' }),
    expected: outcome({ session: 'error', idea: stopped, note: 'Evaluation timed out', retryAt: null }) },
  { name: 'restart', state: 'evaluating', event: { type: 'restarted', replyTo: null },
    expected: outcome({ session: 'error', idea: stopped, note: 'Evaluation interrupted by a restart', retryAt: { after: 0 } }) },
  { name: 'sweeper', state: 'evaluating', event: { type: 'sweeper' },
    expected: outcome({ session: 'errorIdle', idea: stopped, note: 'Evaluation interrupted', retryAt: in10 }) },
  // proposed
  { name: 'proposed: run ends, replyTo null, success', state: 'proposed', event: runEnded({ type: 'success' }),
    expected: outcome({ session: 'open' }) },
  { name: 'proposed: run ends, replyTo null, error', state: 'proposed', event: runEnded({ type: 'error', reason: 'Stopped at the turn limit (30 turns)' }),
    expected: outcome({ session: 'open' }) },
  { name: 'proposed: run ends, replyTo null, stop', state: 'proposed', event: runEnded({ type: 'aborted', by: 'stop', actorName: 'Ana' }),
    expected: outcome({ session: 'open' }) },
  { name: 'proposed: run ends, replyTo null, timeout', state: 'proposed', event: runEnded({ type: 'aborted', by: 'timeout' }),
    expected: outcome({ session: 'open' }) },
  { name: 'proposed: run ends, replyTo set, success', state: 'proposed', event: runEnded({ type: 'success' }, 'active', 'p1'),
    expected: outcome({ session: 'open', clearReplyTo: true, replyNoChange: { reason: null } }) },
  { name: 'proposed: run ends, replyTo set, error', state: 'proposed', event: runEnded({ type: 'error', reason: 'Stopped at the run budget ($1)' }, 'active', 'p1'),
    expected: outcome({ session: 'open', clearReplyTo: true, replyNoChange: { reason: 'Stopped at the run budget ($1)' } }) },
  { name: 'proposed: run ends, replyTo set, stop', state: 'proposed', event: runEnded({ type: 'aborted', by: 'stop', actorName: 'Ana' }, 'active', 'p1'),
    expected: outcome({ session: 'open', clearReplyTo: true, replyNoChange: { reason: 'Stopped by Ana' } }) },
  { name: 'proposed: run ends, replyTo set, timeout', state: 'proposed', event: runEnded({ type: 'aborted', by: 'timeout' }, 'active', 'p1'),
    expected: outcome({ session: 'open', clearReplyTo: true, replyNoChange: { reason: 'Timed out' } }) },
  { name: 'proposed: run ends aborted by revoke (replyTo null)', state: 'proposed', event: runEnded({ type: 'aborted', by: 'revoke', actorName: 'Ana' }, 'error'),
    expected: outcome({ session: 'revoked', clearReplyTo: true }) },
  { name: 'proposed: run ends aborted by revoke (replyTo set)', state: 'proposed', event: runEnded({ type: 'aborted', by: 'revoke', actorName: 'Ana' }, 'error', 'p1'),
    expected: outcome({ session: 'revoked', clearReplyTo: true }) },
  { name: 'proposed: revoked while idle', state: 'proposed', event: { type: 'revokedIdle', actorName: 'Ana' },
    expected: outcome({ session: 'revoked', clearReplyTo: true }) },
  { name: 'proposed: restart, replyTo null', state: 'proposed', event: { type: 'restarted', replyTo: null },
    expected: outcome({ session: 'open' }) },
  { name: 'proposed: restart, replyTo set', state: 'proposed', event: { type: 'restarted', replyTo: 'p1' },
    expected: outcome({ session: 'open', clearReplyTo: true, replyNoChange: { reason: 'Interrupted by a restart' } }) },
  // resolved or archived, and deleted
  { name: 'evaluating: idea resolved or archived', state: 'evaluating', event: { type: 'ideaClosed' },
    expected: outcome({ session: 'complete', stopRunning: true }) },
  { name: 'proposed: idea resolved or archived', state: 'proposed', event: { type: 'ideaClosed' },
    expected: outcome({ session: 'complete', stopRunning: true }) },
  ...IDEA_STATES.map((state): Row => ({
    name: `${state}: idea deleted`, state, event: { type: 'deleted' }, expected: outcome({ session: 'revoked', stopRunning: true })
  }))
]

describe('evaluationOutcome: the lifecycle table (M4 S4)', () => {
  for (const row of rows) {
    it(row.name, () => {
      expect(evaluationOutcome(row.state, row.event)).toEqual(row.expected)
    })
  }

  it('lets the awaitingInput row win over the error and abort rows below it', () => {
    expect(evaluationOutcome('evaluating', runEnded({ type: 'aborted', by: 'revoke' }, 'awaitingInput'))).toEqual(outcome({ session: 'open' }))
  })

  it('names someone when the actor is unknown', () => {
    expect(evaluationOutcome('evaluating', runEnded({ type: 'aborted', by: 'stop' }))?.note).toBe('Evaluation stopped by an admin')
  })
})

describe('evaluationOutcome: every other pair changes nothing', () => {
  const samples: EvaluationEvent[] = [
    { type: 'startFailed', failure: 'AgentBusy' },
    { type: 'startFailed', failure: 'other', reason: 'x' },
    runEnded({ type: 'success' }),
    runEnded({ type: 'error', reason: 'x' }),
    runEnded({ type: 'aborted', by: 'stop' }),
    runEnded({ type: 'aborted', by: 'revoke' }),
    runEnded({ type: 'aborted', by: 'timeout' }),
    runEnded({ type: 'success' }, 'awaitingInput'),
    runEnded({ type: 'success' }, 'active', 'p1'),
    { type: 'revokedIdle', actorName: 'Ana' },
    { type: 'restarted', replyTo: null },
    { type: 'restarted', replyTo: 'p1' },
    { type: 'sweeper' },
    { type: 'ideaClosed' },
    { type: 'deleted' }
  ]
  const covered = (state: IdeaState, event: EvaluationEvent) => {
    if (event.type === 'deleted') return true
    if (state === 'evaluating') return true
    if (state === 'proposed') return !['startFailed', 'sweeper'].includes(event.type)
    return false
  }

  for (const state of IDEA_STATES) {
    for (const event of samples) {
      const label = `${state} + ${event.type}${event.type === 'runEnded' ? ` (${event.outcome.type}, ${event.sessionState}, ${event.replyTo ?? 'no reply'})` : ''}`
      it(`${label}: ${covered(state, event) ? 'in the table' : 'no change'}`, () => {
        const result = evaluationOutcome(state, event)
        if (covered(state, event)) {
          expect(result).not.toBeNull()
        } else {
          expect(result).toBeNull()
        }
      })
    }
  }
})

describe('resolveRetryAt', () => {
  const at = Date.UTC(2026, 11, 14, 22, 30)
  it('gives null, an offset from now, or the next UTC midnight', () => {
    expect(resolveRetryAt(null, at)).toBeNull()
    expect(resolveRetryAt({ after: 0 }, at)).toBe(at)
    expect(resolveRetryAt({ after: 10 * MIN }, at)).toBe(at + 10 * MIN)
    expect(resolveRetryAt('nextUtcMidnight', at)).toBe(Date.UTC(2026, 11, 15))
  })
})
