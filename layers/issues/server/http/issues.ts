import { Effect } from 'effect'
import { HttpApiBuilder } from 'effect/http-api'
import { Api } from '#layers/core/shared/api'
import { CurrentEvent } from '#layers/core/shared/http'
import type { DomainFailure } from '#layers/core/shared/errors'
import { respondErrors } from '#layers/core/server/http/errors'
import { requestOriginOf } from '#layers/core/server/http/origin'
import { Events } from '#layers/core/server/realtime/service'
import { eventStreamResponse, topicEvents } from '#layers/core/server/realtime/sse'
import { CurrentUser } from '#layers/auth/shared/session'
import type { Workspaces } from '#layers/workspace/server/domain/ports'
import { eventForClient } from '../../shared/events'
import type { LiveEvent } from '../../shared/events'
import { issueEventsOn } from '../infrastructure/issues-layers'
import * as UseCases from '../usecases/issues'

/** Changes made by this request are tagged with the tab that sent it (`CLIENT_ID_HEADER`). */
const withOrigin = <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.flatMap(
  CurrentEvent,
  event => Effect.provide(effect, issueEventsOn(requestOriginOf(event)))
)

/** The signed-in user's id, then `use`, answering domain failures (and tagging published changes). */
const asUser = <A, E extends DomainFailure, R>(use: (userId: string) => Effect.Effect<A, E, R>) =>
  respondErrors(withOrigin(Effect.flatMap(CurrentUser, user => use(user.id))))

export const IssuesHandlers = HttpApiBuilder.group(Api, 'issues', handlers => Effect.succeed(handlers
  .handle('listByTeam', ({ params }) => asUser(userId => UseCases.listTeamIssues(userId, params.slug, params.key)))
  .handle('create', ({ params, payload }) => asUser(userId => UseCases.createIssue(userId, params.slug, params.key, Effect.succeed(payload))))
  .handle('get', ({ params }) => asUser(userId => UseCases.getIssue(userId, params.slug, params.identifier)))
  .handle('update', ({ params, payload }) => asUser(userId => UseCases.updateIssue(userId, params.slug, params.identifier, Effect.succeed(payload))))
  .handle('delete', ({ params }) => asUser(userId => UseCases.deleteIssue(userId, params.slug, params.identifier)))
  .handle('restore', ({ params }) => asUser(userId => UseCases.restoreIssue(userId, params.slug, params.identifier)))
  .handle('timeline', ({ params }) => asUser(userId => UseCases.getIssueTimeline(userId, params.slug, params.identifier)))
  .handle('addComment', ({ params, payload }) => asUser(userId => UseCases.addComment(userId, params.slug, params.identifier, Effect.succeed(payload))))
  .handle('updateComment', ({ params, payload }) =>
    asUser(userId => UseCases.updateComment(userId, params.slug, params.identifier, params.commentId, Effect.succeed(payload))))
  .handle('deleteComment', ({ params }) =>
    asUser(userId => UseCases.deleteComment(userId, params.slug, params.identifier, params.commentId)))
  .handle('trash', ({ params }) => asUser(userId => UseCases.listDeletedIssues(userId, params.slug)))
  /** Tab ids are never sent to anyone: `eventForClient` drops the origin. */
  .handle('events', ({ params }) => asUser(userId => Effect.gen(function* () {
    const subscription = yield* UseCases.listEventTopics(userId, params.slug)
    const clientId = requestOriginOf(yield* CurrentEvent)
    const events = yield* Events
    const services = yield* Effect.context<Workspaces>()
    // Still a member once the stream listens (see topicEvents).
    const stillAllowed = UseCases.listEventTopics(userId, params.slug).pipe(
      Effect.as(true),
      Effect.catch(() => Effect.succeed(false)),
      Effect.provide(services)
    )
    return eventStreamResponse(topicEvents(events, subscription, message => eventForClient(message as unknown as LiveEvent, clientId), stillAllowed))
  })))
))
