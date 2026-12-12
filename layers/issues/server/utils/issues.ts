import type { H3Event } from 'h3'
import type { IssueDeps } from '#layers/issues/server/usecases/facades'
import type { IssueEvent } from '#layers/issues/shared/events'
import { createCommentRepository } from '#layers/issues/server/infrastructure/comment-repository'
import { createIssueRepository } from '#layers/issues/server/infrastructure/issue-repository'
import { createWorkspaceRepository } from '#layers/workspace/server/infrastructure/workspace-repository'

/** Composition root for the issue use-cases. Changes are tagged with the tab that made them. */
export function useIssueDeps(event: H3Event): IssueDeps {
  const db = useDb()
  const origin = requestOrigin(event)
  return {
    workspaces: createWorkspaceRepository(db),
    issues: createIssueRepository(db),
    comments: createCommentRepository(db),
    events: {
      publish: (topic, change) => useEventBus().publish(topic, { ...change, origin } satisfies IssueEvent)
    }
  }
}
