import { Effect } from 'effect'
import { HttpEffect, HttpServerResponse } from 'effect/http'
import { HttpApiBuilder } from 'effect/http-api'
import { Api } from '#layers/core/shared/api'
import { CurrentEvent } from '#layers/core/shared/http'
import type { DomainFailure } from '#layers/core/shared/errors'
import { respondErrors } from '#layers/core/server/http/errors'
import { requestOriginOf } from '#layers/core/server/http/origin'
import { liveUpdatesOn } from '#layers/core/server/realtime/live-updates'
import { CurrentUser } from '#layers/auth/shared/session'
import * as Members from '../usecases/members'
import * as Invites from '../usecases/invites'

/** The signed-in user's id, then `use`, answering domain failures. */
const asUser = <A, E extends DomainFailure, R>(use: (userId: string) => Effect.Effect<A, E, R>) => respondErrors(Effect.flatMap(
  CurrentEvent,
  event => Effect.flatMap(CurrentUser, user => use(user.id)).pipe(Effect.provide(liveUpdatesOn(requestOriginOf(event))))
))

/** Keeps every response to this request, errors included, out of any cache. */
const noStore = HttpEffect.appendPreResponseHandler((_request, response) =>
  Effect.succeed(HttpServerResponse.setHeader(response, 'cache-control', 'no-store')))

export const MembersHandlers = HttpApiBuilder.group(Api, 'members', handlers => Effect.succeed(handlers
  .handle('list', ({ params }) => asUser(userId => Members.listMembers(userId, params.slug)))
  .handle('changeRole', ({ params, payload }) => asUser(userId => Members.changeMemberRole(userId, params.slug, params.userId, payload)))
  .handle('remove', ({ params }) => asUser(userId => Members.removeMember(userId, params.slug, params.userId)))
  .handle('listInvites', ({ params }) => asUser(userId => Invites.listInvites(userId, params.slug)))
  .handle('createInvite', ({ params, payload }) => asUser(userId => Invites.createInvite(userId, params.slug, payload)))
  .handle('revokeInvite', ({ params }) => asUser(userId => Invites.revokeInvite(userId, params.slug, params.inviteId)))
  .handle('previewInvite', ({ params }) => Effect.andThen(noStore, asUser(userId => Invites.previewInvite(userId, params.token))))
  .handle('acceptInvite', ({ params }) => asUser(userId => Invites.acceptInvite(userId, params.token)))
))
