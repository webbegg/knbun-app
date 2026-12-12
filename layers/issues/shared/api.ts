import { Schema } from 'effect'
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from 'effect/http-api'
import { JsonBody } from '#layers/core/shared/http'
import { Authentication } from '#layers/auth/shared/session'
import { CreateIssuePayload, UpdateIssuePayload } from './domain'
import { CommentPayload } from './detail'
import { Issue, IssueComment, Issues, Timeline } from './types'

const workspace = { slug: Schema.String }
const issue = { slug: Schema.String, identifier: Schema.String }
const comment = { ...issue, commentId: Schema.String }

/**
 * Issues, their comments and timeline, the trash, and the live-update stream. Non-members
 * of the workspace or team get 404, as for something missing. Every endpoint needs a
 * session, checked first: `JsonBody` is listed before `Authentication` so it runs after it.
 */
export class IssuesApi extends HttpApiGroup.make('issues').add(
  HttpApiEndpoint.get('listByTeam', '/api/workspaces/:slug/teams/:key/issues', { params: { ...workspace, key: Schema.String }, success: Issues }),
  HttpApiEndpoint.post('create', '/api/workspaces/:slug/teams/:key/issues', {
    params: { ...workspace, key: Schema.String },
    payload: CreateIssuePayload,
    success: Issue.pipe(HttpApiSchema.status(201))
  }),
  HttpApiEndpoint.get('get', '/api/workspaces/:slug/issues/:identifier', { params: issue, success: Issue }),
  HttpApiEndpoint.patch('update', '/api/workspaces/:slug/issues/:identifier', { params: issue, payload: UpdateIssuePayload, success: Issue }),
  /** Moves the issue to the trash (restorable); answers the issue. */
  HttpApiEndpoint.delete('delete', '/api/workspaces/:slug/issues/:identifier', { params: issue, success: Issue }),
  HttpApiEndpoint.post('restore', '/api/workspaces/:slug/issues/:identifier/restore', { params: issue, success: Issue }),
  HttpApiEndpoint.get('timeline', '/api/workspaces/:slug/issues/:identifier/timeline', { params: issue, success: Timeline }),
  HttpApiEndpoint.post('addComment', '/api/workspaces/:slug/issues/:identifier/comments', {
    params: issue,
    payload: CommentPayload,
    success: IssueComment.pipe(HttpApiSchema.status(201))
  }),
  HttpApiEndpoint.patch('updateComment', '/api/workspaces/:slug/issues/:identifier/comments/:commentId', { params: comment, payload: CommentPayload, success: IssueComment }),
  HttpApiEndpoint.delete('deleteComment', '/api/workspaces/:slug/issues/:identifier/comments/:commentId', { params: comment, success: HttpApiSchema.NoContent }),
  /** Deleted issues of the caller's teams, most recent first. */
  HttpApiEndpoint.get('trash', '/api/workspaces/:slug/trash', { params: workspace, success: Issues }),
  /**
   * Server-sent events (`text/event-stream`): what changed in the caller's teams and in what
   * the workspace shares. `?client=<tab id>` skips that tab's own changes (EventSource
   * cannot send headers).
   */
  HttpApiEndpoint.get('events', '/api/workspaces/:slug/events', { params: workspace, success: Schema.String })
).middleware(JsonBody).middleware(Authentication) {}
