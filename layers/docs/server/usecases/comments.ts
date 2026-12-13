import { Clock, Effect } from 'effect'
import { Forbidden, NotFound } from '#layers/core/shared/errors'
import { Workspaces } from '#layers/workspace/server/domain/ports'
import { DocCommentsPort, Docs } from '../domain/ports'

/** The document, if the actor is a member of its workspace. Outsiders get not_found. */
const requireDoc = Effect.fn(function* (actorId: string, slug: string, id: string) {
  const membership = yield* (yield* Workspaces).findMembership(slug, actorId)
  if (!membership) {
    return yield* new NotFound({ message: 'Workspace not found' })
  }
  const doc = yield* (yield* Docs).find(membership.workspace.id, id)
  if (!doc) {
    return yield* new NotFound({ message: 'Document not found' })
  }
  return { workspace: membership.workspace, doc }
})

const commentNotFound = () => new NotFound({ message: 'Comment not found' })

/** Oldest first. */
export const listDocComments = Effect.fn('docs.listComments')(function* (actorId: string, slug: string, docId: string) {
  const { doc } = yield* requireDoc(actorId, slug, docId)
  return yield* (yield* DocCommentsPort).list(doc.id)
})

/** Any member may comment. */
export const addDocComment = Effect.fn('docs.addComment')(function* (actorId: string, slug: string, docId: string, body: string) {
  const { doc } = yield* requireDoc(actorId, slug, docId)
  const comment = yield* (yield* DocCommentsPort).create({
    id: crypto.randomUUID(), documentId: doc.id, authorId: actorId, body, at: yield* Clock.currentTimeMillis
  })
  if (!comment) {
    return yield* new NotFound({ message: 'Document not found' })
  }
  return comment
})

/** The comment, if it is on this document and written by the actor. */
const requireOwnComment = Effect.fn(function* (actorId: string, slug: string, docId: string, commentId: string) {
  const { doc } = yield* requireDoc(actorId, slug, docId)
  const comment = yield* (yield* DocCommentsPort).find(doc.id, commentId)
  if (!comment) {
    return yield* commentNotFound()
  }
  if (comment.author?.id !== actorId) {
    return yield* new Forbidden({ message: 'Only the author can change this comment' })
  }
  return comment
})

export const editDocComment = Effect.fn('docs.editComment')(function* (actorId: string, slug: string, docId: string, commentId: string, body: string) {
  const comment = yield* requireOwnComment(actorId, slug, docId, commentId)
  const edited = yield* (yield* DocCommentsPort).edit(comment.id, actorId, body, yield* Clock.currentTimeMillis)
  if (!edited) {
    return yield* commentNotFound()
  }
  return edited
})

export const deleteDocComment = Effect.fn('docs.deleteComment')(function* (actorId: string, slug: string, docId: string, commentId: string) {
  const comment = yield* requireOwnComment(actorId, slug, docId, commentId)
  if (!(yield* (yield* DocCommentsPort).delete(comment.id, actorId))) {
    return yield* commentNotFound()
  }
})
