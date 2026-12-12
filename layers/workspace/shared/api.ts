import { Schema } from 'effect'
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from 'effect/http-api'
import { JsonBody } from '#layers/core/shared/http'
import { Authentication } from '#layers/auth/shared/session'
import { CreateWorkspacePayload } from './domain'
import { CreatedWorkspace, Workspace, WorkspaceShell } from './types'

/**
 * The signed-in user's workspaces. Every endpoint needs a session, checked first: `JsonBody`
 * is listed before `Authentication` so it runs after it (see `JsonBody`).
 */
export class WorkspacesApi extends HttpApiGroup.make('workspaces').add(
  HttpApiEndpoint.get('list', '/api/workspaces', { success: Schema.mutable(Schema.Array(Workspace)) }),
  HttpApiEndpoint.post('create', '/api/workspaces', {
    payload: CreateWorkspacePayload,
    success: CreatedWorkspace.pipe(HttpApiSchema.status(201))
  }),
  /** Non-members get 404, as for a missing workspace, so slugs cannot be probed. */
  HttpApiEndpoint.get('shell', '/api/workspaces/:slug', { params: { slug: Schema.String }, success: WorkspaceShell })
).middleware(JsonBody).middleware(Authentication) {}
