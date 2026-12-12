import { Effect } from 'effect'
import { HttpApiBuilder } from 'effect/http-api'
import { Api } from '#layers/core/shared/api'
import { CurrentEvent } from '#layers/core/shared/http'
import type { DomainFailure } from '#layers/core/shared/errors'
import { respondErrors } from '#layers/core/server/http/errors'
import { requestOriginOf } from '#layers/core/server/http/origin'
import { liveUpdatesOn } from '#layers/core/server/realtime/live-updates'
import { CurrentUser } from '#layers/auth/shared/session'
import { LABELS_PER_WORKSPACE_MAX } from '../../shared/labels'
import * as UseCases from '../usecases/labels'

/** The signed-in user's id, then `use`, answering domain failures. */
const asUser = <A, E extends DomainFailure, R>(use: (userId: string) => Effect.Effect<A, E, R>) => respondErrors(Effect.flatMap(
  CurrentEvent,
  event => Effect.flatMap(CurrentUser, user => use(user.id)).pipe(Effect.provide(liveUpdatesOn(requestOriginOf(event))))
))

export const LabelsHandlers = HttpApiBuilder.group(Api, 'labels', handlers => Effect.succeed(handlers
  .handle('list', ({ params }) => asUser(userId => UseCases.listLabels(userId, params.slug)))
  .handle('create', ({ params, payload }) => asUser(userId => UseCases.createLabel(userId, params.slug, payload, LABELS_PER_WORKSPACE_MAX)))
  .handle('update', ({ params, payload }) => asUser(userId => UseCases.updateLabel(userId, params.slug, params.labelId, payload)))
  .handle('delete', ({ params }) => asUser(userId => UseCases.deleteLabel(userId, params.slug, params.labelId)))
))
