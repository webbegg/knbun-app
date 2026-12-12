import { Context, Effect, Layer } from 'effect'
import { membershipTopic, workspaceTopic } from '#layers/core/shared/realtime'
import type { WorkspaceChange, WorkspaceEvents } from '#layers/core/shared/realtime'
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
}>()('knbun/core/LiveUpdates') {}

/** On the app's bus, workspace changes tagged with `origin` (the tab that made them, or null). */
export const liveUpdatesOn = (origin: string | null) => Layer.effect(LiveUpdates, Effect.map(
  Effect.service(Events),
  events => LiveUpdates.of({
    membershipChanged: (workspaceId, userId) => events.publish(membershipTopic(workspaceId, userId), {}),
    workspaceChanged: (workspaceId, change) =>
      events.publish(workspaceTopic(workspaceId), { scope: 'workspace', ...change, origin } satisfies WorkspaceChange & { origin: string | null })
  })
))

/** Over the Promise callbacks the old `(deps, …)` use-cases took, for the facades (D11). */
export const liveUpdatesFrom = (deps: { revoke: (topic: string) => void, workspaceEvents: WorkspaceEvents }) => Layer.succeed(LiveUpdates, LiveUpdates.of({
  membershipChanged: (workspaceId, userId) => Effect.sync(() => deps.revoke(membershipTopic(workspaceId, userId))),
  workspaceChanged: (workspaceId, change) => Effect.sync(() => deps.workspaceEvents.publish(workspaceId, change))
}))
