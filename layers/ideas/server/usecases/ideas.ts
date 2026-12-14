import { Clock, Effect } from 'effect'
import { Forbidden, Invalid, NotFound, RateLimited } from '#layers/core/shared/errors'
import { LiveUpdates } from '#layers/core/server/realtime/live-updates'
import { Workspaces } from '#layers/workspace/server/domain/ports'
import { titleFromNote } from '../../shared/ideas'
import { extractReferences } from '../../shared/references'
import { CAPTURE_LIMIT_REASON, CAPTURE_WINDOW_MS, CAPTURES_PER_HOUR_MAX, IDEA_SEARCH_MAX } from '../../shared/domain'
import type { CaptureIdeaData, IdeaDetail, IdeaFilter } from '../../shared/domain'
import { Ideas } from '../domain/ports'

/** At most this many ideas in a list. */
const LIST_MAX = 500

/** The actor's membership. Outsiders get not_found so slugs can't be probed. */
export const requireMember = Effect.fn(function* (actorId: string, slug: string) {
  const membership = yield* (yield* Workspaces).findMembership(slug, actorId)
  if (!membership) {
    return yield* new NotFound({ message: 'Workspace not found' })
  }
  return membership
})

const notFound = () => new NotFound({ message: 'Idea not found' })

const requireIdea = Effect.fn(function* (workspaceId: string, id: string) {
  const idea = yield* (yield* Ideas).find(workspaceId, id)
  if (!idea) {
    return yield* notFound()
  }
  return idea
})

/** Tells members' open apps that an idea changed. */
export const announceIdea = (workspaceId: string, ideaId: string) =>
  Effect.flatMap(LiveUpdates, live => live.ideasChanged(workspaceId, { ideaId }))

/**
 * Any member captures (D5). A `clientKey` the workspace already has returns that idea
 * (`created: false`) and changes nothing. At most CAPTURES_PER_HOUR_MAX new ideas per
 * workspace per hour (429 `CaptureLimit`), whoever captures them.
 */
export const captureIdea = Effect.fn('ideas.capture')(function* (actorId: string, slug: string, data: CaptureIdeaData) {
  const { workspace } = yield* requireMember(actorId, slug)
  const ideas = yield* Ideas
  const stored = yield* ideas.findByClientKey(workspace.id, data.clientKey)
  if (stored !== undefined) {
    return { idea: yield* requireIdea(workspace.id, stored), created: false }
  }
  const at = yield* Clock.currentTimeMillis
  const id = crypto.randomUUID()
  const since = at - CAPTURE_WINDOW_MS
  const result = yield* ideas.capture({
    id,
    workspaceId: workspace.id,
    createdBy: actorId,
    clientKey: data.clientKey,
    title: titleFromNote(data.note),
    note: data.note,
    retryAt: null,
    at
  }, extractReferences(data.note, data.references ?? []), { max: CAPTURES_PER_HOUR_MAX, since })
  if (result === 'limit') {
    const oldest = (yield* ideas.oldestCaptureSince(workspace.id, since)) ?? at
    return yield* new RateLimited({
      message: `A workspace can capture up to ${CAPTURES_PER_HOUR_MAX} ideas an hour. Try again later.`,
      retryAfterSeconds: Math.max(1, Math.ceil((oldest + CAPTURE_WINDOW_MS - at) / 1000)),
      reason: CAPTURE_LIMIT_REASON
    })
  }
  if (result === 'duplicate') {
    // The same device sent it twice at once: the other request stored it.
    const raced = yield* ideas.findByClientKey(workspace.id, data.clientKey)
    if (raced === undefined) {
      return yield* new Invalid({ message: 'This capture could not be stored; send it again' })
    }
    return { idea: yield* requireIdea(workspace.id, raced), created: false }
  }
  const idea: IdeaDetail = yield* requireIdea(workspace.id, id)
  yield* announceIdea(workspace.id, id)
  return { idea, created: true }
})

/** Any member; newest first, archived included. */
export const listIdeas = Effect.fn('ideas.list')(function* (actorId: string, slug: string, filter: IdeaFilter) {
  const { workspace } = yield* requireMember(actorId, slug)
  if (filter.q !== undefined && filter.q.length > IDEA_SEARCH_MAX) {
    return yield* new Invalid({ message: `Search for at most ${IDEA_SEARCH_MAX} characters` })
  }
  return yield* (yield* Ideas).list(workspace.id, filter, LIST_MAX)
})

export const getIdea = Effect.fn('ideas.get')(function* (actorId: string, slug: string, id: string) {
  const { workspace } = yield* requireMember(actorId, slug)
  return yield* requireIdea(workspace.id, id)
})

/** The capturer, owners and admins (S2). */
export const deleteIdea = Effect.fn('ideas.delete')(function* (actorId: string, slug: string, id: string) {
  const { workspace, role } = yield* requireMember(actorId, slug)
  const ideas = yield* Ideas
  const idea = yield* ideas.capturer(workspace.id, id)
  if (!idea) {
    return yield* notFound()
  }
  if (idea.createdBy !== actorId && role === 'member') {
    return yield* new Forbidden({ message: 'Only its capturer, owners and admins can delete this idea' })
  }
  if (!(yield* ideas.delete(id))) {
    return yield* notFound()
  }
  yield* announceIdea(workspace.id, id)
})
