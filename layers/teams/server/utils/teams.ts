import type { H3Event } from 'h3'
import type { TeamDeps } from '#layers/teams/server/usecases/teams'
import { createTeamRepository } from '#layers/teams/server/infrastructure/team-repository'
import { createWorkspaceRepository } from '#layers/workspace/server/infrastructure/workspace-repository'

/** Composition root for the team use-cases. */
export function useTeamDeps(event: H3Event): TeamDeps {
  const db = useDb()
  return {
    teams: createTeamRepository(db),
    workspaces: createWorkspaceRepository(db),
    events: { revoke: topic => useEventBus().publish(topic, {}) },
    workspaceEvents: useWorkspaceEvents(event)
  }
}
