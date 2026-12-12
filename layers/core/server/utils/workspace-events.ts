import type { H3Event } from 'h3'
import { workspaceTopic } from '#layers/core/shared/realtime'
import type { WorkspaceChange, WorkspaceEvents } from '#layers/core/shared/realtime'

/** Publishes WorkspaceChanges on the bus, tagged with the tab that made them (so it skips its own). */
export function useWorkspaceEvents(event: H3Event): WorkspaceEvents {
  const origin = requestOrigin(event)
  return {
    publish: (workspaceId, change) =>
      useEventBus().publish(workspaceTopic(workspaceId), { scope: 'workspace', ...change, origin } satisfies WorkspaceChange & { origin: string | null })
  }
}
