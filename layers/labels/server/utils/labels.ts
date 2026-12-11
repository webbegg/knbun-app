import type { LabelDeps } from '#layers/labels/server/usecases/labels'
import { createLabelRepository } from '#layers/labels/server/infrastructure/label-repository'
import { createWorkspaceRepository } from '#layers/workspace/server/infrastructure/workspace-repository'

/** Composition root for the label use-cases. */
export function useLabelDeps(): LabelDeps {
  const db = useDb()
  return { labels: createLabelRepository(db), workspaces: createWorkspaceRepository(db) }
}
