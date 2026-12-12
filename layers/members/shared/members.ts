import { Schema } from 'effect'
import { MEMBER_ROLES } from '#layers/workspace/shared/domain'
import type { MemberRole } from '#layers/workspace/shared/domain'

/** Someone in the workspace, as the members page lists them. */
export const WorkspaceMember = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  email: Schema.String,
  kind: Schema.Literals(['human', 'agent']),
  role: Schema.Literals(MEMBER_ROLES),
  joinedAt: Schema.Number
})
export type WorkspaceMember = typeof WorkspaceMember.Type
export const WorkspaceMembers = Schema.mutable(Schema.Array(WorkspaceMember))

export const UpdateMemberPayload = Schema.Struct({ role: Schema.Literals(MEMBER_ROLES) })
export type UpdateMemberInput = typeof UpdateMemberPayload.Encoded

type Actor = { id: string, role: MemberRole }
type Target = { id: string, role: MemberRole, kind: 'human' | 'agent' }

/**
 * Why the actor may not give the target this role, or undefined if they may.
 * Owners manage everyone; admins manage admins and members but never owners;
 * agents keep the member role (they are managed on the agents page).
 * Keeping at least one owner is checked separately, against the live data.
 */
export function roleChangeRefusal(actor: Actor, target: Target, role: MemberRole): string | undefined {
  if (target.kind === 'agent') {
    return 'Agents are managed on the agents page'
  }
  if (actor.role === 'member') {
    return 'Only workspace owners and admins can change roles'
  }
  if (actor.role === 'admin' && (target.role === 'owner' || role === 'owner')) {
    return 'Only owners can change who is an owner'
  }
  return undefined
}

/** Why the actor may not remove the target, or undefined if they may. Anyone may leave. */
export function removalRefusal(actor: Actor, target: Target): string | undefined {
  if (target.kind === 'agent') {
    return 'Agents are managed on the agents page'
  }
  if (actor.id === target.id) {
    return undefined
  }
  if (actor.role === 'member') {
    return 'Only workspace owners and admins can remove people'
  }
  if (actor.role === 'admin' && target.role === 'owner') {
    return 'Only owners can remove an owner'
  }
  return undefined
}
