import { Cause, Effect, Layer } from 'effect'
import { liveUpdatesOn } from '#layers/core/server/realtime/live-updates'
import type { LiveUpdates } from '#layers/core/server/realtime/live-updates'
import type { Events } from '#layers/core/server/realtime/service'
import { EvaluationHooks } from '#layers/agents/server/domain/ports'
import type { EvaluationHooksShape } from '#layers/agents/server/domain/ports'
import { Ideas } from '../domain/ports'
import { applyEvaluationEvent } from '../usecases/evaluation-lifecycle'
import { ideaBriefing } from '../usecases/idea-briefing'

/** The proposal a reply run is about, if the run that just ended was one (S9). */
const replyingOf = Effect.fn(function* (ideaId: string) {
  return (yield* (yield* Ideas).startInfo(ideaId))?.replyingProposalId ?? null
})

type HookServices = Exclude<Effect.Services<ReturnType<typeof applyEvaluationEvent> | ReturnType<typeof ideaBriefing> | ReturnType<typeof replyingOf>>, LiveUpdates>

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
      : guarded('reporting the end of an evaluation run', Effect.gen(function* () {
          const ideaId = session.targetIdeaId!
          yield* applyEvaluationEvent(ideaId, { type: 'runEnded', outcome, sessionState, replyTo: yield* replyingOf(ideaId) }, session)
        })),
    onReconciled: session => session.targetIdeaId === null
      ? Effect.void
      : guarded('reconciling an evaluation', Effect.gen(function* () {
          const ideaId = session.targetIdeaId!
          yield* applyEvaluationEvent(ideaId, { type: 'restarted', replyTo: yield* replyingOf(ideaId) }, session)
        })),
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
