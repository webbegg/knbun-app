import { Effect } from 'effect'
import { Forbidden, NotFound } from '#layers/core/shared/errors'
import { LiveUpdates } from '#layers/core/server/realtime/live-updates'
import { Workspaces } from '#layers/workspace/server/domain/ports'
import { Ideas } from '../domain/ports'

/** The actor's membership. Outsiders get not_found so slugs can't be probed. */
export const requireMember = Effect.fn(function* (actorId: string, slug: string) {
  const membership = yield* (yield* Workspaces).findMembership(slug, actorId)
  if (!membership) {
    return yield* new NotFound({ message: 'Workspace not found' })
  }
  return membership
})

/** The member, if an owner or admin: starting and continuing agent runs is theirs (M4 D5). */
export const requireManager = Effect.fn(function* (actorId: string, slug: string, what: string) {
  const membership = yield* requireMember(actorId, slug)
  if (membership.role === 'member') {
    return yield* new Forbidden({ message: `Only workspace owners and admins can ${what}` })
  }
  return membership
})

export const notFound = () => new NotFound({ message: 'Idea not found' })

export const requireIdea = Effect.fn(function* (workspaceId: string, id: string) {
  const idea = yield* (yield* Ideas).find(workspaceId, id)
  if (!idea) {
    return yield* notFound()
  }
  return idea
})

/** Tells members' open apps that an idea changed. */
export const announceIdea = (workspaceId: string, ideaId: string) =>
  Effect.flatMap(LiveUpdates, live => live.ideasChanged(workspaceId, { ideaId }))
