import { Context, Effect, Layer } from 'effect'
import { membershipTopic, workspaceTopic } from '#layers/core/shared/realtime'
import type { BoardsChange, DocsChange, IdeasChange, SessionsChange, WorkspaceChange, WorkspaceEvents } from '#layers/core/shared/realtime'
import { Events } from './service'

/**
 * What use-cases announce on the live-update streams, without knowing about the bus.
 * Provided per request (`liveUpdatesOn`): workspace changes are tagged with the tab that
 * made them, so that tab's own stream skips them.
 */
export class LiveUpdates extends Context.Service<LiveUpdates, {
  /** Someone's teams or workspace changed: their open streams close and reconnect (see `membershipTopic`). */
  readonly membershipChanged: (workspaceId: string, userId: string) => Effect.Effect<void>
  /** Something the whole workspace shares changed (see `WorkspaceChange`). */
  readonly workspaceChanged: (workspaceId: string, change: Omit<WorkspaceChange, 'scope'>) => Effect.Effect<void>
  /** A document (or its revisions or comments) changed (see `DocsChange`). */
  readonly docsChanged: (workspaceId: string, change: Omit<DocsChange, 'scope'>) => Effect.Effect<void>
  /** An agent session changed (see `SessionsChange`). */
  readonly sessionsChanged: (workspaceId: string, change: Omit<SessionsChange, 'scope'>) => Effect.Effect<void>
  /** An idea changed (see `IdeasChange`). */
  readonly ideasChanged: (workspaceId: string, change: Omit<IdeasChange, 'scope'>) => Effect.Effect<void>
  /** Boards changed (see `BoardsChange`). */
  readonly boardsChanged: (workspaceId: string, change: Omit<BoardsChange, 'scope'>) => Effect.Effect<void>
}>()('knbun/core/LiveUpdates') {}

/** On the app's bus, workspace changes tagged with `origin` (the tab that made them, or null). */
export const liveUpdatesOn = (origin: string | null) => Layer.effect(LiveUpdates, Effect.map(
  Effect.service(Events),
  events => LiveUpdates.of({
    membershipChanged: (workspaceId, userId) => events.publish(membershipTopic(workspaceId, userId), {}),
    workspaceChanged: (workspaceId, change) =>
      events.publish(workspaceTopic(workspaceId), { scope: 'workspace', ...change, origin } satisfies WorkspaceChange & { origin: string | null }),
    docsChanged: (workspaceId, change) =>
      events.publish(workspaceTopic(workspaceId), { scope: 'docs', ...change, origin } satisfies DocsChange & { origin: string | null }),
    sessionsChanged: (workspaceId, change) =>
      events.publish(workspaceTopic(workspaceId), { scope: 'sessions', ...change, origin } satisfies SessionsChange & { origin: string | null }),
    ideasChanged: (workspaceId, change) =>
      events.publish(workspaceTopic(workspaceId), { scope: 'ideas', ...change, origin } satisfies IdeasChange & { origin: string | null }),
    boardsChanged: (workspaceId, change) =>
      events.publish(workspaceTopic(workspaceId), { scope: 'boards', ...change, origin } satisfies BoardsChange & { origin: string | null })
  })
))

/** Over plain callbacks, for the use-case tests (`usecases/testing.ts`). */
export const liveUpdatesFrom = (deps: {
  revoke: (topic: string) => void
  workspaceEvents: WorkspaceEvents
  /** Docs changes; dropped when not given. */
  docsEvents?: (workspaceId: string, change: Omit<DocsChange, 'scope'>) => void
  /** Sessions changes; dropped when not given. */
  sessionsEvents?: (workspaceId: string, change: Omit<SessionsChange, 'scope'>) => void
  /** Ideas changes; dropped when not given. */
  ideasEvents?: (workspaceId: string, change: Omit<IdeasChange, 'scope'>) => void
  /** Boards changes; dropped when not given. */
  boardsEvents?: (workspaceId: string, change: Omit<BoardsChange, 'scope'>) => void
}) => Layer.succeed(LiveUpdates, LiveUpdates.of({
  membershipChanged: (workspaceId, userId) => Effect.sync(() => deps.revoke(membershipTopic(workspaceId, userId))),
  workspaceChanged: (workspaceId, change) => Effect.sync(() => deps.workspaceEvents.publish(workspaceId, change)),
  docsChanged: (workspaceId, change) => Effect.sync(() => deps.docsEvents?.(workspaceId, change)),
  sessionsChanged: (workspaceId, change) => Effect.sync(() => deps.sessionsEvents?.(workspaceId, change)),
  ideasChanged: (workspaceId, change) => Effect.sync(() => deps.ideasEvents?.(workspaceId, change)),
  boardsChanged: (workspaceId, change) => Effect.sync(() => deps.boardsEvents?.(workspaceId, change))
}))
