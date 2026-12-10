import type { WorkspaceDeps } from '#layers/workspace/server/usecases/workspace'
import { createWorkspaceRepository } from '#layers/workspace/server/infrastructure/workspace-repository'

/** Composition root for the workspace use-cases. */
export function useWorkspaceDeps(): WorkspaceDeps {
  return { workspaces: createWorkspaceRepository(useDb()) }
}
