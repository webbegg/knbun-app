import { Cause, Clock, Effect, Schedule } from 'effect'
import { Conflict, isDomainFailure, RateLimited } from '#layers/core/shared/errors'
import { liveUpdatesOn } from '#layers/core/server/realtime/live-updates'
import { startServerSession, answerEvaluation } from '#layers/agents/server/usecases/runner'
import { AGENT_REFUSALS } from '#layers/agents/shared/agent-settings'
import { isFinalSessionState } from '#layers/agents/shared/sessions'
import { RETRY_AFTER_START_MS, SWEEP_AFTER_MS } from '../../shared/evaluation-outcome'
import type { StartFailure } from '../../shared/evaluation-outcome'
import { nextIdeaState } from '../../shared/ideas'
import { Ideas } from '../domain/ports'
import { IdeaWork } from '../infrastructure/idea-work'
import { announceIdea, requireIdea, requireManager } from './common'
import { chooseCandidates } from './candidates'
import { applyEvaluationEvent } from './evaluation-lifecycle'
import { resolveSettled } from './decide'

/** The first prompt of every evaluation session: the idea reaches the agent only inside its fenced briefing (S4). */
export const EVALUATION_PROMPT = 'Evaluate the idea in your briefing.'

/** `reason` of the 409 when an idea already has an open evaluation session (D8). */
export const EVALUATION_RUNNING_REASON = 'EvaluationRunning'

/** How many due ideas one tick of the retry job starts, at most. */
const RETRY_BATCH = 20

/** M3's refusals by name, or `other` with a plain reason (the lifecycle table's `startFailed` rows). */
function startFailureOf(error: unknown): { failure: StartFailure, reason: string } {
  if (error instanceof Conflict && error.reason === AGENT_REFUSALS.notConfigured) return { failure: 'AgentNotConfigured', reason: error.message }
  if (error instanceof Conflict && error.reason === AGENT_REFUSALS.secretMissing) return { failure: 'AgentSecretMissing', reason: error.message }
  if (error instanceof RateLimited && error.reason === AGENT_REFUSALS.busy) return { failure: 'AgentBusy', reason: error.message }
  if (error instanceof RateLimited && error.reason === AGENT_REFUSALS.budgetReached) return { failure: 'AgentBudgetReached', reason: error.message }
  return { failure: 'other', reason: isDomainFailure(error) ? error.message : 'an unexpected error' }
}

const evaluationRunning = () => new Conflict({ message: 'This idea already has an evaluation in progress', reason: EVALUATION_RUNNING_REASON })

/** At most one open evaluation session per idea (409 `EvaluationRunning`, D8). */
const requireNoOpenEvaluation = Effect.fn(function* (ideaId: string) {
  if ((yield* (yield* Ideas).sessionsOf(ideaId)).some(s => !isFinalSessionState(s.state))) {
    return yield* evaluationRunning()
  }
})

/**
 * Starts an idea's evaluation (S4): (1) claims the idea with one conditional update, so a
 * second concurrent start finds nothing to claim and returns; (2) chooses the candidate
 * projects; (3) runs M3's limit checks, opens the session through `startServerSession` and
 * starts its first run. A failure after (1) and before the first run begins is the table's
 * `startFailed`. `createdBy` is who triggered it, null for the retry job. 409
 * `EvaluationRunning` when the idea already has an open evaluation session.
 */
export const startEvaluation = Effect.fn('ideas.startEvaluation')(function* (ideaId: string, createdBy: string | null) {
  const ideas = yield* Ideas
  const idea = yield* ideas.startInfo(ideaId)
  if (!idea || idea.state !== 'new') {
    return 'skipped' as const
  }
  yield* requireNoOpenEvaluation(ideaId)
  const claimed = yield* ideas.claim(ideaId, yield* Clock.currentTimeMillis)
  if (claimed === undefined) {
    return 'skipped' as const
  }
  yield* announceIdea(idea.workspaceId, ideaId)
  const started = yield* Effect.exit(Effect.gen(function* () {
    // Stored before the session starts, so its first run's briefing, and any later one, reads them.
    yield* ideas.setCandidates(ideaId, yield* chooseCandidates(idea, claimed.forcedProjectId))
    yield* startServerSession({ id: idea.workspaceId, slug: idea.workspaceSlug }, createdBy, {
      kind: 'evaluation',
      prompt: EVALUATION_PROMPT,
      target: () => Effect.succeed({ kind: 'idea', label: idea.title, issueId: null, ideaId, teamId: null, projectId: null })
    })
  }))
  if (started._tag === 'Success') {
    // The session exists and its run has begun: a failure here is a logged defect, never a
    // `startFailed` (that would end a running session). The project stays for the next start.
    yield* ideas.clearForcedProject(ideaId).pipe(
      Effect.catchCause(cause => Cause.hasInterruptsOnly(cause) ? Effect.interrupt : Effect.logError(`[ideas] could not clear the forced project of ${ideaId}`, cause))
    )
    return 'started' as const
  }
  if (Cause.hasInterruptsOnly(started.cause)) {
    return yield* Effect.failCause(started.cause)
  }
  yield* ideas.setCandidates(ideaId, null)
  // Whatever the session start created is already ended as error (`startServerSession` undoes it).
  yield* applyEvaluationEvent(ideaId, { type: 'startFailed', ...startFailureOf(Cause.squash(started.cause)) })
  return 'failed' as const
})

/**
 * Starts `startEvaluation` after the request has answered, in the app's scope (a capture never
 * waits on a model call). Nothing escapes: a start that fails is the lifecycle's business, one
 * that cannot even be recorded is logged, and the retry job picks the idea up again.
 */
export const beginEvaluation = Effect.fn('ideas.beginEvaluation')(function* (ideaId: string, createdBy: string | null) {
  const work = yield* IdeaWork
  const services = yield* Effect.context<Effect.Services<ReturnType<typeof startEvaluation>>>()
  yield* work.fork(startEvaluation(ideaId, createdBy).pipe(
    Effect.asVoid,
    Effect.provide(services),
    Effect.catchCause(cause => Cause.hasInterruptsOnly(cause)
      ? Effect.interrupt
      : Effect.logWarning(`[ideas] the evaluation of ${ideaId} did not start`, cause))
  ))
})

/** "Evaluate now" (owners and admins): 409 unless the idea is `new`. The start runs in the background (S4). */
export const evaluateIdea = Effect.fn('ideas.evaluate')(function* (actorId: string, slug: string, ideaId: string) {
  const { workspace } = yield* requireManager(actorId, slug, 'start an evaluation')
  const idea = yield* requireIdea(workspace.id, ideaId)
  if (idea.state !== 'new') {
    return yield* new Conflict({ message: 'This idea is not waiting to be evaluated', reason: 'IdeaNotNew' })
  }
  yield* requireNoOpenEvaluation(ideaId)
  const at = yield* Clock.currentTimeMillis
  // The retry job starts it only if this background start is lost.
  yield* (yield* Ideas).setRetryAt(ideaId, at + RETRY_AFTER_START_MS, at)
  yield* announceIdea(workspace.id, ideaId)
  yield* beginEvaluation(ideaId, actorId)
  return yield* requireIdea(workspace.id, ideaId)
})

/**
 * "Evaluate again" (owners and admins): 409 unless `resolved` or `archived`; applies `reopened`, then starts (S4).
 * `forcedProject` (S11's Reopen) is kept among the candidates until a session starts, and the
 * idea waits as "Reopened for <project>".
 */
export const reopenIdea = Effect.fn('ideas.reopen')(function* (actorId: string, slug: string, ideaId: string, forcedProject?: { id: string, name: string }) {
  const { workspace } = yield* requireManager(actorId, slug, 'evaluate an idea again')
  const idea = yield* requireIdea(workspace.id, ideaId)
  const to = nextIdeaState(idea.state, { type: 'reopened' })
  if (to === null) {
    return yield* new Conflict({ message: 'Only a resolved or archived idea can be evaluated again', reason: 'IdeaNotClosed' })
  }
  yield* requireNoOpenEvaluation(ideaId)
  const at = yield* Clock.currentTimeMillis
  if (!(yield* (yield* Ideas).transition(ideaId, idea.state, to, {
    at,
    note: forcedProject === undefined ? null : `Reopened for ${forcedProject.name}`,
    retryAt: at + RETRY_AFTER_START_MS,
    archivedReason: null,
    ...forcedProject !== undefined && { forcedProjectId: forcedProject.id }
  }))) {
    return yield* new Conflict({ message: 'This idea changed meanwhile; try again', reason: 'IdeaNotClosed' })
  }
  yield* announceIdea(workspace.id, ideaId)
  yield* beginEvaluation(ideaId, actorId)
  return yield* requireIdea(workspace.id, ideaId)
})

/** Answers the question an evaluation asked (owners and admins): only while its session is `awaitingInput`; resumes like a chat message. */
export const answerIdea = Effect.fn('ideas.answer')(function* (actorId: string, slug: string, ideaId: string, body: string) {
  const { workspace } = yield* requireManager(actorId, slug, 'answer an evaluation')
  const idea = yield* requireIdea(workspace.id, ideaId)
  const session = (yield* (yield* Ideas).sessionsOf(ideaId)).find(s => !isFinalSessionState(s.state))
  if (idea.state !== 'evaluating' || session?.state !== 'awaitingInput') {
    return yield* new Conflict({ message: 'This evaluation is not waiting for an answer', reason: 'NotAwaitingAnswer' })
  }
  yield* answerEvaluation(actorId, slug, session.id, body)
  yield* announceIdea(workspace.id, ideaId)
  return yield* requireIdea(workspace.id, ideaId)
})

/**
 * The sweeper (S4): an idea `evaluating` for over 5 minutes (by `updated_at`) while none of its
 * non-final evaluation sessions is running or `awaitingInput` is interrupted: its idle sessions
 * end as error and it goes back to `new` for the retry.
 */
export const sweepEvaluations = Effect.fn('ideas.sweep')(function* () {
  const ideas = yield* Ideas
  const now = yield* Clock.currentTimeMillis
  for (const id of yield* ideas.staleEvaluating(now - SWEEP_AFTER_MS, RETRY_BATCH)) {
    const open = (yield* ideas.sessionsOf(id)).filter(s => !isFinalSessionState(s.state))
    if (open.some(s => s.runningSince !== null || s.state === 'awaitingInput')) {
      continue
    }
    yield* applyEvaluationEvent(id, { type: 'sweeper' })
  }
})

/** `proposed` ideas with no pending proposal left, resolved through the decision's own path (S6, R4-001). */
const resolveSettledIdeas = Effect.fn('ideas.resolveSettledIdeas')(function* () {
  const ideas = yield* Ideas
  for (const id of yield* ideas.undecidedResolution(RETRY_BATCH)) {
    yield* resolveSettled(id).pipe(
      Effect.catchCause(cause => Cause.hasInterruptsOnly(cause) ? Effect.interrupt : Effect.logWarning(`[ideas] resolving ${id} failed`, cause))
    )
  }
})

/** The retry job's tick (D10): starts exactly the `new` ideas whose `retry_at` has passed (no creator), then sweeps, then resolves decided ideas left `proposed`. */
export const retryEvaluations = Effect.fn('ideas.retry')(function* () {
  const ideas = yield* Ideas
  const now = yield* Clock.currentTimeMillis
  for (const id of yield* ideas.dueForRetry(now, RETRY_BATCH)) {
    // One idea's failure must not keep the others from starting. An idea that already has
    // an open session is left alone, and no longer retried.
    yield* startEvaluation(id, null).pipe(
      Effect.catch(error => error instanceof Conflict && error.reason === EVALUATION_RUNNING_REASON
        ? Effect.asVoid(ideas.setRetryAt(id, null, now))
        : Effect.fail(error)),
      Effect.catchCause(cause => Cause.hasInterruptsOnly(cause) ? Effect.interrupt : Effect.logWarning(`[ideas] the retry of ${id} failed`, cause))
    )
  }
  yield* sweepEvaluations()
  yield* resolveSettledIdeas()
})

/** The retry job: once at startup, then every minute, for as long as the fiber runs. A failed tick is logged. */
export const retryEvaluationsJob = retryEvaluations().pipe(
  Effect.provide(liveUpdatesOn(null)),
  Effect.catchCause(cause => Cause.hasInterruptsOnly(cause) ? Effect.interrupt : Effect.sync(() => console.error('[knbun] retrying idea evaluations failed', Cause.pretty(cause)))),
  Effect.repeat(Schedule.spaced('1 minute')),
  Effect.asVoid
)
