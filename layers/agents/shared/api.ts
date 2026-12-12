import { Schema } from 'effect'
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from 'effect/http-api'
import { JsonBody } from '#layers/core/shared/http'
import { Authentication } from '#layers/auth/shared/session'
import { Agents, CreateAgentPayload, CreatedAgent, CreatedToken, CreateTokenPayload } from './agents'

const base = '/api/workspaces/:slug/agents'
const workspace = { slug: Schema.String }
const agent = { ...workspace, agentId: Schema.String }
const token = { ...agent, tokenId: Schema.String }

/**
 * A workspace's agents and their API tokens, for owners and admins (members get 403,
 * non-members 404). A token's secret is only in the response that creates it. Every endpoint
 * needs a session, checked first: `JsonBody` is listed before `Authentication` so it runs after it.
 */
export class AgentsApi extends HttpApiGroup.make('agents').add(
  HttpApiEndpoint.get('list', base, { params: workspace, success: Agents }),
  HttpApiEndpoint.post('create', base, { params: workspace, payload: CreateAgentPayload, success: CreatedAgent.pipe(HttpApiSchema.status(201)) }),
  /** Takes it out of the workspace and revokes its tokens; the account stays, for history. */
  HttpApiEndpoint.delete('remove', `${base}/:agentId`, { params: agent, success: HttpApiSchema.NoContent }),
  HttpApiEndpoint.post('createToken', `${base}/:agentId/tokens`, { params: agent, payload: CreateTokenPayload, success: CreatedToken.pipe(HttpApiSchema.status(201)) }),
  HttpApiEndpoint.delete('revokeToken', `${base}/:agentId/tokens/:tokenId`, { params: token, success: HttpApiSchema.NoContent })
).middleware(JsonBody).middleware(Authentication) {}
