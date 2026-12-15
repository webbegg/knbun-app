import { Effect, Layer } from 'effect'
import { HttpApiBuilder } from 'effect/http-api'
import { Api } from '#layers/core/shared/api'
import { CurrentEvent } from '#layers/core/shared/http'
import type { DomainFailure } from '#layers/core/shared/errors'
import { respondErrors } from '#layers/core/server/http/errors'
import { requestOriginOf } from '#layers/core/server/http/origin'
import { CurrentUser } from '#layers/auth/shared/session'
import { issueEventsOn } from '#layers/issues/server/infrastructure/issues-layers'
import * as Scoring from '../usecases/scoring'

/** The signed-in user's id, then `use`, answering domain failures; changes are tagged with the tab. */
const asUser = <A, E extends DomainFailure, R>(use: (userId: string) => Effect.Effect<A, E, R>) => respondErrors(Effect.flatMap(
  CurrentEvent,
  event => Effect.flatMap(CurrentUser, user => use(user.id)).pipe(Effect.provide(Layer.mergeAll(issueEventsOn(requestOriginOf(event)))))
))

export const ReadinessHandlers = HttpApiBuilder.group(Api, 'readiness', handlers => Effect.succeed(handlers
  .handle('get', ({ params }) => asUser(userId => Scoring.getReadiness(userId, params.slug, params.identifier)))
  .handle('check', ({ params }) => asUser(userId => Scoring.checkReadiness(userId, params.slug, params.identifier)))
  .handle('team', ({ params }) => asUser(userId => Scoring.getTeamVerdicts(userId, params.slug, params.teamKey)))
))
