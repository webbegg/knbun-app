import type { ProjectDeps } from '#layers/projects/server/usecases/projects'
import { createProjectRepository } from '#layers/projects/server/infrastructure/project-repository'
import { createWorkspaceRepository } from '#layers/workspace/server/infrastructure/workspace-repository'

/** Composition root for the project use-cases. */
export function useProjectDeps(): ProjectDeps {
  const db = useDb()
  return { projects: createProjectRepository(db), workspaces: createWorkspaceRepository(db) }
}
