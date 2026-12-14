import { Effect } from 'effect'
import { HttpApiBuilder } from 'effect/http-api'
import { Api } from '#layers/core/shared/api'
import { CurrentEvent } from '#layers/core/shared/http'
import type { DomainFailure } from '#layers/core/shared/errors'
import { respondErrors } from '#layers/core/server/http/errors'
import { requestOriginOf } from '#layers/core/server/http/origin'
import { liveUpdatesOn } from '#layers/core/server/realtime/live-updates'
import { CurrentUser } from '#layers/auth/shared/session'
import * as UseCases from '../usecases/sessions'
import * as Runner from '../usecases/runner'

/** The signed-in user's id, then `use`, answering domain failures; changes are tagged with the tab. */
const asUser = <A, E extends DomainFailure, R>(use: (userId: string) => Effect.Effect<A, E, R>) => respondErrors(Effect.flatMap(
  CurrentEvent,
  event => Effect.flatMap(CurrentUser, user => use(user.id)).pipe(Effect.provide(liveUpdatesOn(requestOriginOf(event))))
))

export const SessionsHandlers = HttpApiBuilder.group(Api, 'sessions', handlers => Effect.succeed(handlers
  .handle('list', ({ params, query }) => asUser(userId => UseCases.listSessions(userId, params.slug, query)))
  .handle('create', ({ params, payload }) => asUser(userId => payload.tool === 'knbun'
    ? Runner.createServerSession(userId, params.slug, payload)
    : UseCases.createSession(userId, params.slug, payload)))
  .handle('get', ({ params }) => asUser(userId => UseCases.getSession(userId, params.slug, params.sessionId)))
  .handle('revoke', ({ params }) => asUser(userId => UseCases.revokeSession(userId, params.slug, params.sessionId)))
  .handle('message', ({ params, payload }) => asUser(userId => Runner.sendMessage(userId, params.slug, params.sessionId, payload.body)))
  .handle('stop', ({ params }) => asUser(userId => Runner.stopRun(userId, params.slug, params.sessionId)))
  .handle('complete', ({ params }) => asUser(userId => Runner.completeChat(userId, params.slug, params.sessionId)))
))
