import { Effect } from 'effect'
import { HttpApiBuilder } from 'effect/http-api'
import { Api } from '#layers/core/shared/api'
import { CurrentEvent } from '#layers/core/shared/http'
import type { DomainFailure } from '#layers/core/shared/errors'
import { respondErrors } from '#layers/core/server/http/errors'
import { requestOriginOf } from '#layers/core/server/http/origin'
import { liveUpdatesOn } from '#layers/core/server/realtime/live-updates'
import { CurrentUser } from '#layers/auth/shared/session'
import type { DocFilter, DocKind } from '../../shared/domain'
import * as Docs from '../usecases/docs'
import * as Comments from '../usecases/comments'

/** The signed-in user's id, then `use`, answering domain failures; changes are tagged with the tab. */
const asUser = <A, E extends DomainFailure, R>(use: (userId: string) => Effect.Effect<A, E, R>) => respondErrors(Effect.flatMap(
  CurrentEvent,
  event => Effect.flatMap(CurrentUser, user => use(user.id)).pipe(Effect.provide(liveUpdatesOn(requestOriginOf(event))))
))

/** `?projectId=none` means workspace-level documents only. */
const toFilter = ({ projectId, kind }: { projectId?: string, kind?: DocKind }): DocFilter => ({
  ...projectId !== undefined && { projectId: projectId === 'none' ? null : projectId },
  ...kind !== undefined && { kind }
})

export const DocsHandlers = HttpApiBuilder.group(Api, 'docs', handlers => Effect.succeed(handlers
  .handle('list', ({ params, query }) => asUser(userId => Docs.listDocs(userId, params.slug, toFilter(query))))
  .handle('search', ({ params, query: { q, ...filter } }) => asUser(userId => Docs.searchDocs(userId, params.slug, q ?? '', toFilter(filter))))
  .handle('create', ({ params, payload }) => asUser(userId => Docs.createDoc(userId, params.slug, payload)))
  .handle('get', ({ params }) => asUser(userId => Docs.getDoc(userId, params.slug, params.docId)))
  .handle('update', ({ params, payload }) => asUser(userId => Docs.updateDoc(userId, params.slug, params.docId, payload)))
  .handle('delete', ({ params }) => asUser(userId => Docs.deleteDoc(userId, params.slug, params.docId)))
  .handle('listRevisions', ({ params }) => asUser(userId => Docs.listRevisions(userId, params.slug, params.docId)))
  .handle('getRevision', ({ params }) => asUser(userId => Docs.getRevision(userId, params.slug, params.docId, params.revisionId)))
  .handle('listComments', ({ params }) => asUser(userId => Comments.listDocComments(userId, params.slug, params.docId)))
  .handle('addComment', ({ params, payload }) => asUser(userId => Comments.addDocComment(userId, params.slug, params.docId, payload.body)))
  .handle('editComment', ({ params, payload }) =>
    asUser(userId => Comments.editDocComment(userId, params.slug, params.docId, params.commentId, payload.body)))
  .handle('deleteComment', ({ params }) => asUser(userId => Comments.deleteDocComment(userId, params.slug, params.docId, params.commentId)))
))
