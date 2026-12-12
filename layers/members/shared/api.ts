import { Schema } from 'effect'
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from 'effect/http-api'
import { JsonBody } from '#layers/core/shared/http'
import { Authentication } from '#layers/auth/shared/session'
import { UpdateMemberPayload, WorkspaceMember, WorkspaceMembers } from './members'
import { AcceptedInvite, CreatedInvite, CreateInvitePayload, InvitePreview, PendingInvites } from './invites'

const workspace = { slug: Schema.String }
const member = { slug: Schema.String, userId: Schema.String }
const invite = { slug: Schema.String, inviteId: Schema.String }
const link = { token: Schema.String }

/**
 * Who is in a workspace and the invites to join it. Non-members of the workspace get 404, as
 * for something missing. Every endpoint needs a session, checked first: `JsonBody` is listed
 * before `Authentication` so it runs after it.
 */
export class MembersApi extends HttpApiGroup.make('members').add(
  HttpApiEndpoint.get('list', '/api/workspaces/:slug/members', { params: workspace, success: WorkspaceMembers }),
  HttpApiEndpoint.patch('changeRole', '/api/workspaces/:slug/members/:userId', { params: member, payload: UpdateMemberPayload, success: WorkspaceMember }),
  /** Removing someone, or leaving. */
  HttpApiEndpoint.delete('remove', '/api/workspaces/:slug/members/:userId', { params: member, success: HttpApiSchema.NoContent }),

  /** Pending invites, for owners and admins. */
  HttpApiEndpoint.get('listInvites', '/api/workspaces/:slug/invites', { params: workspace, success: PendingInvites }),
  HttpApiEndpoint.post('createInvite', '/api/workspaces/:slug/invites', {
    params: workspace,
    payload: CreateInvitePayload,
    success: CreatedInvite.pipe(HttpApiSchema.status(201))
  }),
  HttpApiEndpoint.delete('revokeInvite', '/api/workspaces/:slug/invites/:inviteId', { params: invite, success: HttpApiSchema.NoContent }),

  /** What the invite page shows to whoever holds the link. Never cached: the link is the secret. */
  HttpApiEndpoint.get('previewInvite', '/api/invites/:token', { params: link, success: InvitePreview }),
  HttpApiEndpoint.post('acceptInvite', '/api/invites/:token/accept', { params: link, success: AcceptedInvite })
).middleware(JsonBody).middleware(Authentication) {}
