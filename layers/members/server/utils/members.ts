import type { InviteDeps } from '#layers/members/server/usecases/invites'
import type { MemberDeps } from '#layers/members/server/usecases/members'
import { createInviteRepository } from '#layers/members/server/infrastructure/invite-repository'
import { createMemberRepository } from '#layers/members/server/infrastructure/member-repository'
import { createWorkspaceRepository } from '#layers/workspace/server/infrastructure/workspace-repository'

/** Composition root for the invite use-cases. */
export function useInviteDeps(): InviteDeps {
  const db = useDb()
  return {
    invites: createInviteRepository(db),
    workspaces: createWorkspaceRepository(db)
  }
}

/** Composition root for the member use-cases. */
export function useMemberDeps(): MemberDeps {
  const db = useDb()
  return {
    members: createMemberRepository(db),
    workspaces: createWorkspaceRepository(db),
    events: { revoke: topic => useEventBus().publish(topic, {}) }
  }
}
