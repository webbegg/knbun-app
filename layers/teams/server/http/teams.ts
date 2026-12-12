import { Effect } from 'effect'
import { HttpApiBuilder } from 'effect/http-api'
import { Api } from '#layers/core/shared/api'
import { CurrentEvent } from '#layers/core/shared/http'
import type { DomainFailure } from '#layers/core/shared/errors'
import { respondErrors } from '#layers/core/server/http/errors'
import { requestOriginOf } from '#layers/core/server/http/origin'
import { liveUpdatesOn } from '#layers/core/server/realtime/live-updates'
import { CurrentUser } from '#layers/auth/shared/session'
import * as UseCases from '../usecases/teams'

/**
 * The signed-in user's id, then `use`, answering domain failures. What it announces is
 * tagged with the tab that sent the request (`CLIENT_ID_HEADER`).
 */
const asUser = <A, E extends DomainFailure, R>(use: (userId: string) => Effect.Effect<A, E, R>) => respondErrors(Effect.flatMap(
  CurrentEvent,
  event => Effect.flatMap(CurrentUser, user => use(user.id)).pipe(Effect.provide(liveUpdatesOn(requestOriginOf(event))))
))

export const TeamsHandlers = HttpApiBuilder.group(Api, 'teams', handlers => Effect.succeed(handlers
  .handle('list', ({ params }) => asUser(userId => UseCases.listTeams(userId, params.slug)))
  .handle('create', ({ params, payload }) => asUser(userId => UseCases.createTeam(userId, params.slug, payload)))
  .handle('rename', ({ params, payload }) => asUser(userId => UseCases.renameTeam(userId, params.slug, params.key, payload)))
  .handle('archive', ({ params }) => asUser(userId => UseCases.archiveTeam(userId, params.slug, params.key)))
  .handle('unarchive', ({ params }) => asUser(userId => UseCases.unarchiveTeam(userId, params.slug, params.key)))
  .handle('addMember', ({ params }) => asUser(userId => UseCases.addTeamMember(userId, params.slug, params.key, params.userId)))
  .handle('removeMember', ({ params }) => asUser(userId => UseCases.removeTeamMember(userId, params.slug, params.key, params.userId)))
))
