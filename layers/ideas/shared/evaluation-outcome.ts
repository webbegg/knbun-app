import type { RunOutcome, SessionState } from '#layers/agents/shared/sessions'
import type { IdeaEvent, IdeaState } from './ideas'

/**
 * What happens to an idea and its evaluation session when something happens to either (M4
 * S4): the single implementation of `## Evaluation lifecycle` in tasks/m4-ideas.md. Pure:
 * the ideas layer's `EvaluationHooks` applies the answer. The rule is keyed on the idea's
 * state when the event happens, never on its state when the run started.
 */

/** How long a waiting or failed evaluation waits before the retry job starts it again. */
export const RETRY_AFTER_FAILURE_MS = 10 * 60 * 1000
/** A capture, Evaluate now and reopen set this before their background start (D10). */
export const RETRY_AFTER_START_MS = 2 * 60 * 1000
/** An idea `evaluating` this long with no run going is swept (by `updated_at`). */
export const SWEEP_AFTER_MS = 5 * 60 * 1000

const DAY_MS = 24 * 60 * 60 * 1000

/** When the retry job may start the idea again: `after` ms from now (0: at once), the next UTC midnight, or never. */
export type RetryAt = { after: number } | 'nextUtcMidnight'

export function resolveRetryAt(retryAt: RetryAt | null, now: number): number | null {
  if (retryAt === null) return null
  if (retryAt === 'nextUtcMidnight') return Math.floor(now / DAY_MS) * DAY_MS + DAY_MS
  return now + retryAt.after
}

/** Why a start never began a run: M3's refusals by name, or anything else. */
export type StartFailure = 'AgentBusy' | 'AgentBudgetReached' | 'AgentNotConfigured' | 'AgentSecretMissing' | 'other'

export type EvaluationEvent
  = | { type: 'startFailed', failure: StartFailure, reason?: string }
  /** From `onRunEnded`, the one report of a run's end. `replyTo`: the proposal a reply run was about (S9), else null. */
    | { type: 'runEnded', outcome: RunOutcome, sessionState: SessionState, replyTo: string | null }
  /** From `onRevokedIdle`: a revoke of an evaluation session with no running run. */
    | { type: 'revokedIdle', actorName: string }
  /** From `onReconciled`: startup found a run the last process left going. */
    | { type: 'restarted', replyTo: string | null }
    | { type: 'sweeper' }
  /** The idea became resolved or archived (the decision's own transition, S6). */
    | { type: 'ideaClosed' }
    | { type: 'deleted' }

/**
 * - `session`: `none` (no session exists), `open` (stays as it is; an error shows as an
 *   activity), `error` (set to error), `revoked` (revoked, a no-op once final), `errorIdle`
 *   (every idle non-final session of the idea set to error), `complete` (completed, a no-op once final).
 * - `stopRunning`: a running run is stopped first.
 * - `idea`: the event applied to the idea, with its `note` and `retryAt`.
 * - `clearReplyTo`, `replyNoChange`: S9's reply thread (`replying_proposal_id` cleared; "No change made" added to the thread).
 */
export interface EvaluationOutcome {
  session: 'none' | 'open' | 'error' | 'revoked' | 'errorIdle' | 'complete'
  stopRunning: boolean
  idea: Extract<IdeaEvent, { type: 'evaluationStopped' }> | null
  note: string | null
  retryAt: RetryAt | null
  clearReplyTo: boolean
  replyNoChange: { reason: string | null } | null
}

const base: EvaluationOutcome = { session: 'none', stopRunning: false, idea: null, note: null, retryAt: null, clearReplyTo: false, replyNoChange: null }
const backToNew = (note: string, retryAt: RetryAt | null, session: EvaluationOutcome['session'] = 'none'): EvaluationOutcome =>
  ({ ...base, session, idea: { type: 'evaluationStopped' }, note, retryAt })

const stoppedBy = (name: string | undefined) => `Evaluation stopped by ${name ?? 'an admin'}`

/** `evaluating`: the table's rows in order, the first match wins. */
function whileEvaluating(event: EvaluationEvent): EvaluationOutcome {
  switch (event.type) {
    case 'startFailed':
      switch (event.failure) {
        case 'AgentBusy':
          return backToNew('Waiting for a free agent slot', { after: RETRY_AFTER_FAILURE_MS })
        case 'AgentBudgetReached':
          return backToNew('Daily agent budget reached; tries again after midnight UTC', 'nextUtcMidnight')
        case 'AgentNotConfigured':
        case 'AgentSecretMissing':
          return backToNew('The built-in agent is not set up', null)
        case 'other':
          return backToNew(`Evaluation could not start: ${event.reason ?? 'unknown error'}`, { after: RETRY_AFTER_FAILURE_MS }, 'error')
      }
      break
    case 'runEnded': {
      // A question was asked: whatever the outcome, the session waits for the answer.
      if (event.sessionState === 'awaitingInput') {
        return { ...base, session: 'open' }
      }
      const { outcome } = event
      switch (outcome.type) {
        case 'success':
          return backToNew('Evaluation ended without proposals', null, 'error')
        case 'error':
          return backToNew(outcome.reason, null, 'error')
        case 'aborted':
          switch (outcome.by) {
            case 'stop':
              return backToNew(stoppedBy(outcome.actorName), null, 'error')
            case 'revoke':
              return backToNew(stoppedBy(outcome.actorName), null, 'revoked')
            case 'timeout':
              return backToNew('Evaluation timed out', null, 'error')
          }
      }
      break
    }
    case 'revokedIdle':
      return backToNew(stoppedBy(event.actorName), null, 'revoked')
    case 'restarted':
      return backToNew('Evaluation interrupted by a restart', { after: 0 }, 'error')
    case 'sweeper':
      return backToNew('Evaluation interrupted', { after: RETRY_AFTER_FAILURE_MS }, 'errorIdle')
    case 'ideaClosed':
      return { ...base, session: 'complete', stopRunning: true }
    case 'deleted':
      return { ...base, session: 'revoked', stopRunning: true }
  }
}

/** `proposed`: proposals stay decidable through any run end; only a revoke closes the conversation. */
function whileProposed(event: EvaluationEvent): EvaluationOutcome | null {
  switch (event.type) {
    case 'runEnded': {
      const { outcome } = event
      // A revoke is checked first, so it reaches the revoke row rather than the replyTo-null one (P3 F49).
      if (outcome.type === 'aborted' && outcome.by === 'revoke') {
        return { ...base, session: 'revoked', clearReplyTo: true }
      }
      if (event.replyTo === null) {
        return { ...base, session: 'open' }
      }
      const reason = outcome.type === 'success'
        ? null
        : outcome.type === 'error'
          ? outcome.reason
          : outcome.by === 'stop' ? `Stopped by ${outcome.actorName ?? 'an admin'}` : 'Timed out'
      return { ...base, session: 'open', clearReplyTo: true, replyNoChange: { reason } }
    }
    case 'revokedIdle':
      return { ...base, session: 'revoked', clearReplyTo: true }
    case 'restarted':
      return event.replyTo === null
        ? { ...base, session: 'open' }
        : { ...base, session: 'open', clearReplyTo: true, replyNoChange: { reason: 'Interrupted by a restart' } }
    case 'ideaClosed':
      return { ...base, session: 'complete', stopRunning: true }
    case 'deleted':
      return { ...base, session: 'revoked', stopRunning: true }
    default:
      return null
  }
}

/** The outcome of `event` for an idea in `ideaState`, or null when the table has no row for the pair. */
export function evaluationOutcome(ideaState: IdeaState, event: EvaluationEvent): EvaluationOutcome | null {
  if (event.type === 'deleted') {
    return { ...base, session: 'revoked', stopRunning: true }
  }
  switch (ideaState) {
    case 'evaluating':
      return whileEvaluating(event)
    case 'proposed':
      return whileProposed(event)
    default:
      return null
  }
}
