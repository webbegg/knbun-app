import type { InviteDeps } from '#layers/members/server/usecases/invites'
import { createInviteRepository } from '#layers/members/server/infrastructure/invite-repository'
import { createWorkspaceRepository } from '#layers/workspace/server/infrastructure/workspace-repository'

/** Composition root for the invite use-cases. */
export function useInviteDeps(): InviteDeps {
  const db = useDb()
  return {
    invites: createInviteRepository(db),
    workspaces: createWorkspaceRepository(db)
  }
}
