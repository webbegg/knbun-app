import type { H3Event } from 'h3'
import type { ProjectDeps } from '#layers/projects/server/usecases/facades'
import { createProjectMilestoneRepository } from '#layers/projects/server/infrastructure/project-milestone-repository'
import { createProjectRepository } from '#layers/projects/server/infrastructure/project-repository'
import { createProjectUpdateRepository } from '#layers/projects/server/infrastructure/project-update-repository'
import { createWorkspaceRepository } from '#layers/workspace/server/infrastructure/workspace-repository'

/** Composition root for the project facades, used by the MCP server until T8. */
export function useProjectDeps(event: H3Event): ProjectDeps {
  const db = useDb()
  return { projects: createProjectRepository(db), updates: createProjectUpdateRepository(db), milestones: createProjectMilestoneRepository(db), workspaces: createWorkspaceRepository(db), events: useWorkspaceEvents(event) }
}
