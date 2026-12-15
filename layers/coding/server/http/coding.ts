import { Effect, Layer } from 'effect'
import { HttpApiBuilder } from 'effect/http-api'
import { Api } from '#layers/core/shared/api'
import { CurrentEvent } from '#layers/core/shared/http'
import type { DomainFailure } from '#layers/core/shared/errors'
import { respondErrors } from '#layers/core/server/http/errors'
import { requestOriginOf } from '#layers/core/server/http/origin'
import { AppUrl } from '#layers/core/server/http/request-context'
import { liveUpdatesOn } from '#layers/core/server/realtime/live-updates'
import { CurrentUser } from '#layers/auth/shared/session'
import { issueEventsOn } from '#layers/issues/server/infrastructure/issues-layers'
import * as Coding from '../usecases/coding'

/** The signed-in user's id, then `use`, answering domain failures; changes are tagged with the tab. */
const asUser = <A, E extends DomainFailure, R>(use: (userId: string) => Effect.Effect<A, E, R>) => respondErrors(Effect.flatMap(
  CurrentEvent,
  event => Effect.flatMap(CurrentUser, user => use(user.id)).pipe(Effect.provide(liveUpdatesOn(requestOriginOf(event))))
))

export const CodingHandlers = HttpApiBuilder.group(Api, 'coding', handlers => Effect.succeed(handlers
  .handle('start', ({ params, payload }) => asUser(userId => Coding.startCoding(userId, params.slug, params.identifier, payload)))
  .handle('diff', ({ params }) => asUser(userId => Coding.codingDiff(userId, params.slug, params.sessionId)))
  .handle('openPr', ({ params, payload }) => asActor(actor => Effect.flatMap(
    Effect.flatMap(CurrentEvent, event => Effect.flatMap(AppUrl, appUrl => appUrl.of(event))),
    appUrl => Coding.openCodingPr(actor, params.slug, params.sessionId, payload, appUrl.replace(/\/+$/, ''))
  )))
  .handle('discard', ({ params }) => asActor(actor => Coding.discardCoding(actor, params.slug, params.sessionId)))
))

/** As `asUser`, with the signed-in user's name and email (knbun commits as them, M6 S5). */
const asActor = <A, E extends DomainFailure, R>(use: (actor: { id: string, name: string, email: string }) => Effect.Effect<A, E, R>) => respondErrors(Effect.flatMap(
  CurrentEvent,
  // Open PR comments on the issue: its change goes out tagged with the tab, as an issue handler's.
  event => Effect.flatMap(CurrentUser, user => use({ id: user.id, name: user.name, email: user.email })).pipe(
    Effect.provide(Layer.merge(liveUpdatesOn(requestOriginOf(event)), issueEventsOn(requestOriginOf(event))))
  )
))
