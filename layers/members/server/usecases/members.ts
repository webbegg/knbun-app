import { Clock, Effect } from 'effect'
import { Conflict, Forbidden, NotFound } from '#layers/core/shared/errors'
import { LiveUpdates } from '#layers/core/server/realtime/live-updates'
import { Workspaces } from '#layers/workspace/server/domain/ports'
import { removalRefusal, roleChangeRefusal } from '../../shared/members'
import type { MemberRole } from '#layers/workspace/shared/domain'
import { Members } from '../domain/ports'

const LAST_OWNER = 'A workspace needs at least one owner'

/** The actor's membership. Outsiders get not_found so slugs can't be probed. */
const requireMember = Effect.fn(function* (actorId: string, slug: string) {
  const membership = yield* (yield* Workspaces).findMembership(slug, actorId)
  if (!membership) {
    return yield* new NotFound({ message: 'Workspace not found' })
  }
  return { workspace: membership.workspace, actor: { id: actorId, role: membership.role } }
})

const requireTarget = Effect.fn(function* (workspaceId: string, userId: string) {
  const target = yield* (yield* Members).find(workspaceId, userId)
  if (!target) {
    return yield* new NotFound({ message: 'Member not found' })
  }
  return target
})

/** Everyone in the workspace. Any member may look. */
export const listMembers = Effect.fn('members.list')(function* (actorId: string, slug: string) {
  const { workspace } = yield* requireMember(actorId, slug)
  return yield* (yield* Members).list(workspace.id)
})

export const changeMemberRole = Effect.fn('members.changeRole')(function* (actorId: string, slug: string, userId: string, { role }: { role: MemberRole }) {
  const { workspace, actor } = yield* requireMember(actorId, slug)
  const target = yield* requireTarget(workspace.id, userId)
  const refusal = roleChangeRefusal(actor, target, role)
  if (refusal) {
    return yield* new Forbidden({ message: refusal })
  }
  if (!(yield* (yield* Members).setRole(workspace.id, userId, role))) {
    return yield* new Conflict({ message: LAST_OWNER })
  }
  return yield* requireTarget(workspace.id, userId)
})

/** Removes someone, or lets them leave. Their issues in the workspace become unassigned. */
export const removeMember = Effect.fn('members.remove')(function* (actorId: string, slug: string, userId: string) {
  const { workspace, actor } = yield* requireMember(actorId, slug)
  const target = yield* requireTarget(workspace.id, userId)
  const refusal = removalRefusal(actor, target)
  if (refusal) {
    return yield* new Forbidden({ message: refusal })
  }
  const members = yield* Members
  if (!(yield* members.remove(workspace.id, userId, actorId, yield* Clock.currentTimeMillis))) {
    // Still there means the owner guard refused; gone means someone else removed them first.
    if (yield* members.find(workspace.id, userId)) {
      return yield* new Conflict({ message: LAST_OWNER })
    }
  }
  // Their open live-update streams close.
  yield* (yield* LiveUpdates).membershipChanged(workspace.id, userId)
})
