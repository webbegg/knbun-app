import { Cause, Effect, Layer } from 'effect'
import { liveUpdatesOn } from '#layers/core/server/realtime/live-updates'
import type { LiveUpdates } from '#layers/core/server/realtime/live-updates'
import type { Events } from '#layers/core/server/realtime/service'
import { EvaluationHooks } from '#layers/agents/server/domain/ports'
import type { EvaluationHooksShape } from '#layers/agents/server/domain/ports'
import { applyEvaluationEvent } from '../usecases/evaluation-lifecycle'
import { ideaBriefing } from '../usecases/idea-briefing'

type HookServices = Exclude<Effect.Services<ReturnType<typeof applyEvaluationEvent> | ReturnType<typeof ideaBriefing>>, LiveUpdates>

/**
 * The `EvaluationHooks` the agents layer calls around an evaluation session (M4 S4, D2): each
 * report becomes a lifecycle event, applied by `evaluationOutcome` to the idea as it is now.
 * A failure is logged and never reaches the run that reported it.
 */
export const EvaluationHooksLive = Layer.effect(EvaluationHooks, Effect.gen(function* () {
  const services = yield* Effect.context<HookServices | Events>()
  // Runs end with no tab: their changes reach every open stream (origin null).
  const runtime = liveUpdatesOn(null).pipe(Layer.provideMerge(Layer.succeedContext(services)))
  const guarded = (what: string, effect: Effect.Effect<void, unknown, Layer.Success<typeof runtime>>) => effect.pipe(
    Effect.provide(runtime),
    Effect.catchCause(cause => Cause.hasInterruptsOnly(cause)
      ? Effect.interrupt
      : Effect.logError(`[ideas] ${what} failed`, cause))
  )
  return {
    onRunEnded: (session, outcome, sessionState) => session.targetIdeaId === null
      ? Effect.void
      // Replies arrive with S9: a run's `replyTo` is always null until then.
      : guarded('reporting the end of an evaluation run', applyEvaluationEvent(session.targetIdeaId, { type: 'runEnded', outcome, sessionState, replyTo: null }, session)),
    onReconciled: session => session.targetIdeaId === null
      ? Effect.void
      : guarded('reconciling an evaluation', applyEvaluationEvent(session.targetIdeaId, { type: 'restarted', replyTo: null }, session)),
    onRevokedIdle: (session, actorName) => session.targetIdeaId === null
      ? Effect.void
      : guarded('reporting a revoked evaluation', applyEvaluationEvent(session.targetIdeaId, { type: 'revokedIdle', actorName }, session)),
    ideaBriefing: (ideaId, viewer) => ideaBriefing(ideaId, viewer).pipe(
      Effect.provide(runtime),
      // A briefing that can't be built (a visibility change, say) is the same as a deleted idea to the run.
      Effect.catch(() => Effect.succeed(null))
    )
  } satisfies EvaluationHooksShape
}))
