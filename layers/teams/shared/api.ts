import { Schema } from 'effect'
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from 'effect/http-api'
import { JsonBody } from '#layers/core/shared/http'
import { Authentication } from '#layers/auth/shared/session'
import { CreateTeamPayload, RenameTeamPayload, TeamSummaries, TeamSummary } from './teams'

const workspace = { slug: Schema.String }
const team = { slug: Schema.String, key: Schema.String }
const member = { ...team, userId: Schema.String }

/**
 * The workspace's teams: listing, creating, renaming, archiving, and who is in them.
 * Non-members of the workspace get 404, as for something missing. Every endpoint needs a
 * session, checked first: `JsonBody` is listed before `Authentication` so it runs after it.
 */
export class TeamsApi extends HttpApiGroup.make('teams').add(
  /** Every team, joined or not. */
  HttpApiEndpoint.get('list', '/api/workspaces/:slug/teams', { params: workspace, success: TeamSummaries }),
  HttpApiEndpoint.post('create', '/api/workspaces/:slug/teams', {
    params: workspace,
    payload: CreateTeamPayload,
    success: TeamSummary.pipe(HttpApiSchema.status(201))
  }),
  HttpApiEndpoint.patch('rename', '/api/workspaces/:slug/teams/:key', { params: team, payload: RenameTeamPayload, success: TeamSummary }),
  HttpApiEndpoint.post('archive', '/api/workspaces/:slug/teams/:key/archive', { params: team, success: TeamSummary }),
  HttpApiEndpoint.delete('unarchive', '/api/workspaces/:slug/teams/:key/archive', { params: team, success: TeamSummary }),
  /** Joining on your own, or being added by an owner or admin. */
  HttpApiEndpoint.put('addMember', '/api/workspaces/:slug/teams/:key/members/:userId', { params: member, success: HttpApiSchema.NoContent }),
  /** Leaving on your own, or being taken off by an owner or admin. */
  HttpApiEndpoint.delete('removeMember', '/api/workspaces/:slug/teams/:key/members/:userId', { params: member, success: HttpApiSchema.NoContent })
).middleware(JsonBody).middleware(Authentication) {}
