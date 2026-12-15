import { Effect, Layer } from 'effect'
import type { Events } from '#layers/core/server/realtime/service'
import { issueEventsOn } from '#layers/issues/server/infrastructure/issues-layers'
import type { IssueEvents } from '#layers/issues/server/domain/ports'
import { ReadinessTools } from '#layers/agents/server/domain/ports'
import { proposeDescription } from '../usecases/research'

type Services = Exclude<Effect.Services<ReturnType<typeof proposeDescription>>, IssueEvents> | Events

/**
 * The agents layer's `ReadinessTools` port (M5 S5, D2): `propose_description` runs the
 * readiness use-case, its changes reaching every open stream (no tab made them).
 */
export const ReadinessToolsLive = Layer.effect(ReadinessTools, Effect.gen(function* () {
  const services = yield* Effect.context<Services>()
  return ReadinessTools.of({
    proposeDescription: (userId, slug, session, input) => proposeDescription(userId, slug, session, input).pipe(
      Effect.provide(issueEventsOn(null)),
      Effect.provide(services)
    )
  })
}))
