import type { IssueDeps } from '#layers/issues/server/usecases/issues'
import { createCommentRepository } from '#layers/issues/server/infrastructure/comment-repository'
import { createIssueRepository } from '#layers/issues/server/infrastructure/issue-repository'
import { createWorkspaceRepository } from '#layers/workspace/server/infrastructure/workspace-repository'

/** Composition root for the issue use-cases. */
export function useIssueDeps(): IssueDeps {
  const db = useDb()
  return { workspaces: createWorkspaceRepository(db), issues: createIssueRepository(db), comments: createCommentRepository(db) }
}
