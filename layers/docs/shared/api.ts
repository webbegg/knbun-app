import { Schema } from 'effect'
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from 'effect/http-api'
import { JsonBody } from '#layers/core/shared/http'
import { Authentication } from '#layers/auth/shared/session'
import {
  CreateDocPayload, Doc, DocComment, DocCommentPayload, DocComments, DocKindSchema, DocRevision, DocRevisionSummaries,
  DocSearchResults, DocSummaries, UpdateDocPayload
} from './domain'

const base = '/api/workspaces/:slug/docs'
const workspace = { slug: Schema.String }
const doc = { ...workspace, docId: Schema.String }
const revision = { ...doc, revisionId: Schema.String }
const comment = { ...doc, commentId: Schema.String }

/** `projectId`: a project's id, or `none` for workspace-level documents; absent for all. */
const filter = {
  projectId: Schema.optionalKey(Schema.String),
  kind: Schema.optionalKey(DocKindSchema)
}

/**
 * A workspace's documents, their revisions and comments. Non-members get 404, as for
 * something missing. Every endpoint needs a session, checked first: `JsonBody` is listed
 * before `Authentication` so it runs after it.
 */
export class DocsApi extends HttpApiGroup.make('docs').add(
  /** Summaries (no body), by title. */
  HttpApiEndpoint.get('list', base, { params: workspace, query: filter, success: DocSummaries }),
  /** `q`: 2–100 characters. Title matches first, at most 20. */
  HttpApiEndpoint.get('search', `${base}/search`, { params: workspace, query: { ...filter, q: Schema.optionalKey(Schema.String) }, success: DocSearchResults }),
  HttpApiEndpoint.post('create', base, { params: workspace, payload: CreateDocPayload, success: Doc.pipe(HttpApiSchema.status(201)) }),
  HttpApiEndpoint.get('get', `${base}/:docId`, { params: doc, success: Doc }),
  /** Edits, moves (`parentId`) or restores; a stale `version` is 409. */
  HttpApiEndpoint.patch('update', `${base}/:docId`, { params: doc, payload: UpdateDocPayload, success: Doc }),
  /** The creator, owners and admins; one with sub-documents is 409. */
  HttpApiEndpoint.delete('delete', `${base}/:docId`, { params: doc, success: HttpApiSchema.NoContent }),

  /** Newest first, without bodies. */
  HttpApiEndpoint.get('listRevisions', `${base}/:docId/revisions`, { params: doc, success: DocRevisionSummaries }),
  HttpApiEndpoint.get('getRevision', `${base}/:docId/revisions/:revisionId`, { params: revision, success: DocRevision }),

  /** Oldest first. */
  HttpApiEndpoint.get('listComments', `${base}/:docId/comments`, { params: doc, success: DocComments }),
  HttpApiEndpoint.post('addComment', `${base}/:docId/comments`, { params: doc, payload: DocCommentPayload, success: DocComment.pipe(HttpApiSchema.status(201)) }),
  HttpApiEndpoint.patch('editComment', `${base}/:docId/comments/:commentId`, { params: comment, payload: DocCommentPayload, success: DocComment }),
  HttpApiEndpoint.delete('deleteComment', `${base}/:docId/comments/:commentId`, { params: comment, success: HttpApiSchema.NoContent })
).middleware(JsonBody).middleware(Authentication) {}
