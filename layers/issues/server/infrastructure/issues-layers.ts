import { Effect, Layer } from 'effect'
import { Db } from '#layers/core/server/db/service'
import { effectPort } from '#layers/core/server/db/port'
import { Events } from '#layers/core/server/realtime/service'
import { Comments, IssueEvents, Issues } from '../domain/ports'
import type { CommentRepository, IssueEventPublisher, IssueRepository } from '../domain/ports'
import { createCommentRepository } from './comment-repository'
import { createIssueRepository } from './issue-repository'

/** The live ports, over the app's database. */
export const IssuesPortsLive = Layer.mergeAll(
  Layer.effect(Issues, Effect.map(Effect.service(Db), db => Issues.of(effectPort(Effect.map(db.client, createIssueRepository))))),
  Layer.effect(Comments, Effect.map(Effect.service(Db), db => Comments.of(effectPort(Effect.map(db.client, createCommentRepository)))))
)

/** Publishes on the app's bus, each change tagged with `origin` (the tab that made it, or null). */
export const issueEventsOn = (origin: string | null) => Layer.effect(IssueEvents, Effect.map(
  Effect.service(Events),
  events => IssueEvents.of({ publish: (topic, change) => events.publish(topic, { ...change, origin }) })
))

/** Over given Promise ports, for the use-case tests (`usecases/testing.ts`). */
export const issuesLayer = (deps: { issues: IssueRepository, comments: CommentRepository, events: IssueEventPublisher }) => Layer.mergeAll(
  Layer.succeed(Issues, Issues.of(effectPort(Effect.succeed(deps.issues)))),
  Layer.succeed(Comments, Comments.of(effectPort(Effect.succeed(deps.comments)))),
  Layer.succeed(IssueEvents, IssueEvents.of({ publish: (topic, change) => Effect.sync(() => deps.events.publish(topic, change)) }))
)
