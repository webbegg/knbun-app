import { Effect, Layer } from 'effect'
import { HttpApiBuilder } from 'effect/http-api'
import { Api } from '#layers/core/shared/api'
import { CurrentEvent } from '#layers/core/shared/http'
import type { DomainFailure } from '#layers/core/shared/errors'
import { respondErrors } from '#layers/core/server/http/errors'
import { requestOriginOf } from '#layers/core/server/http/origin'
import { CurrentUser } from '#layers/auth/shared/session'
import { issueEventsOn } from '#layers/issues/server/infrastructure/issues-layers'
import { liveUpdatesOn } from '#layers/core/server/realtime/live-updates'
import * as Scoring from '../usecases/scoring'
import * as Research from '../usecases/research'
import * as Triage from '../usecases/triage'

/** The signed-in user's id, then `use`, answering domain failures; changes are tagged with the tab. */
const asUser = <A, E extends DomainFailure, R>(use: (userId: string) => Effect.Effect<A, E, R>) => respondErrors(Effect.flatMap(
  CurrentEvent,
  event => Effect.flatMap(CurrentUser, user => use(user.id)).pipe(Effect.provide(Layer.mergeAll(issueEventsOn(requestOriginOf(event)), liveUpdatesOn(requestOriginOf(event)))))
))

export const ReadinessHandlers = HttpApiBuilder.group(Api, 'readiness', handlers => Effect.succeed(handlers
  .handle('get', ({ params }) => asUser(userId => Scoring.getReadiness(userId, params.slug, params.identifier)))
  .handle('check', ({ params }) => asUser(userId => Scoring.checkReadiness(userId, params.slug, params.identifier)))
  .handle('team', ({ params }) => asUser(userId => Scoring.getTeamVerdicts(userId, params.slug, params.teamKey)))
  .handle('research', ({ params }) => asUser(userId => Research.researchIssue(userId, params.slug, params.identifier)))
  .handle('proposal', ({ params }) => asUser(userId => Research.getDescriptionProposal(userId, params.slug, params.identifier)))
  .handle('accept', ({ params, payload }) => asUser(userId => Research.acceptDescription(userId, params.slug, params.identifier, params.proposalId, payload)))
  .handle('reject', ({ params, payload }) => asUser(userId => Research.rejectDescription(userId, params.slug, params.identifier, params.proposalId, payload)))
  .handle('suggestions', ({ params }) => asUser(userId => Triage.listSuggestions(userId, params.slug, params.identifier)))
  .handle('acceptSuggestion', ({ params }) => asUser(userId => Triage.acceptSuggestion(userId, params.slug, params.identifier, params.suggestionId)))
  .handle('dismissSuggestion', ({ params }) => asUser(userId => Triage.dismissSuggestion(userId, params.slug, params.identifier, params.suggestionId)))
))
