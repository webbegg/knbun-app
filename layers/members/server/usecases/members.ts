import { conflict, forbidden, notFound } from '#layers/core/shared/errors'
import { membershipTopic } from '#layers/core/shared/realtime'
import type { WorkspaceRepository } from '#layers/workspace/server/domain/ports'
import { removalRefusal, roleChangeRefusal, updateMemberSchema } from '../../shared/members'
import type { UpdateMemberInput, WorkspaceMember } from '../../shared/members'
import type { MemberRepository } from '../domain/ports'

export interface MemberDeps {
  members: MemberRepository
  workspaces: Pick<WorkspaceRepository, 'findMembership'>
  /** Ends a removed member's live-update streams (see `membershipTopic`). */
  events: { revoke(topic: string): void }
  now?: () => number
}

const LAST_OWNER = 'A workspace needs at least one owner'

/** The actor's membership. Outsiders get not_found so slugs can't be probed. */
async function requireMember({ workspaces }: MemberDeps, actorId: string, slug: string) {
  const membership = await workspaces.findMembership(slug, actorId)
  if (!membership) {
    throw notFound('Workspace not found')
  }
  return { workspace: membership.workspace, actor: { id: actorId, role: membership.role } }
}

async function requireTarget({ members }: MemberDeps, workspaceId: string, userId: string) {
  const target = await members.find(workspaceId, userId)
  if (!target) {
    throw notFound('Member not found')
  }
  return target
}

/** Everyone in the workspace. Any member may look. */
export async function listMembers(deps: MemberDeps, actorId: string, slug: string): Promise<WorkspaceMember[]> {
  const { workspace } = await requireMember(deps, actorId, slug)
  return deps.members.list(workspace.id)
}

export async function changeMemberRole(deps: MemberDeps, actorId: string, slug: string, userId: string, input: UpdateMemberInput): Promise<WorkspaceMember> {
  const { role } = updateMemberSchema.parse(input)
  const { workspace, actor } = await requireMember(deps, actorId, slug)
  const target = await requireTarget(deps, workspace.id, userId)
  const refusal = roleChangeRefusal(actor, target, role)
  if (refusal) {
    throw forbidden(refusal)
  }
  if (!await deps.members.setRole(workspace.id, userId, role)) {
    throw conflict(LAST_OWNER)
  }
  return requireTarget(deps, workspace.id, userId)
}

/** Removes someone, or lets them leave. Their issues in the workspace become unassigned. */
export async function removeMember(deps: MemberDeps, actorId: string, slug: string, userId: string): Promise<void> {
  const { workspace, actor } = await requireMember(deps, actorId, slug)
  const target = await requireTarget(deps, workspace.id, userId)
  const refusal = removalRefusal(actor, target)
  if (refusal) {
    throw forbidden(refusal)
  }
  if (!await deps.members.remove(workspace.id, userId, actorId, (deps.now ?? Date.now)())) {
    // Still there means the owner guard refused; gone means someone else removed them first.
    if (await deps.members.find(workspace.id, userId)) {
      throw conflict(LAST_OWNER)
    }
  }
  deps.events.revoke(membershipTopic(workspace.id, userId))
}
