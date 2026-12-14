import { Schema } from 'effect'
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from 'effect/http-api'
import { JsonBody } from '#layers/core/shared/http'
import { Authentication } from '#layers/auth/shared/session'
import { Agents, CreateAgentPayload, CreatedAgent, CreatedToken, CreateTokenPayload } from './agents'
import { CreatedServerSession, CreatedSession, OpenSessionPayload, Session, SESSION_STATES, SessionDetail, SessionMessagePayload, Sessions } from './sessions'
import { AgentSettings, AgentTestResult, UpdateAgentSettingsPayload } from './agent-settings'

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

const settingsBase = '/api/workspaces/:slug/agent-settings'

/**
 * How the workspace runs knbun's own agent (M3 S3). Owners and admins read; only owners
 * save, remove the key or run a test (others get 403, non-members 404). The API key is
 * write-only: no response carries it or its ciphertext.
 */
export class AgentSettingsApi extends HttpApiGroup.make('agentSettings').add(
  HttpApiEndpoint.get('get', settingsBase, { params: workspace, success: AgentSettings }),
  HttpApiEndpoint.put('update', settingsBase, { params: workspace, payload: UpdateAgentSettingsPayload, success: AgentSettings }),
  /** Forgets the key and goes back to this computer's Claude login. */
  HttpApiEndpoint.delete('deleteApiKey', `${settingsBase}/api-key`, { params: workspace, success: HttpApiSchema.NoContent }),
  HttpApiEndpoint.post('test', `${settingsBase}/test`, { params: workspace, success: AgentTestResult })
).middleware(JsonBody).middleware(Authentication) {}

const sessionsBase = '/api/workspaces/:slug/sessions'
const session = { ...workspace, sessionId: Schema.String }

/**
 * Agent sessions (M2 S5). Members list and read the sessions whose target they can see;
 * owners and admins open and revoke them (others get 403, non-members 404). A session's
 * token is only in the response that opens it. Every write announces a `sessions` change.
 */
export class SessionsApi extends HttpApiGroup.make('sessions').add(
  HttpApiEndpoint.get('list', sessionsBase, {
    params: workspace,
    query: { projectId: Schema.optionalKey(Schema.String), state: Schema.optionalKey(Schema.Literals(SESSION_STATES)) },
    success: Sessions
  }),
  /**
   * An external session (Claude Code, Codex) answers with its token; a server session
   * (`tool: 'knbun'`, M3 S6) with none, its first run already started.
   */
  HttpApiEndpoint.post('create', sessionsBase, {
    params: workspace,
    payload: OpenSessionPayload,
    success: Schema.Union([CreatedSession, CreatedServerSession]).pipe(HttpApiSchema.status(201))
  }),
  HttpApiEndpoint.get('get', `${sessionsBase}/:sessionId`, { params: session, success: SessionDetail }),
  /** Ends it as `error` ("Revoked by …") and revokes its token; a server session's run is aborted. */
  HttpApiEndpoint.post('revoke', `${sessionsBase}/:sessionId/revoke`, { params: session, success: HttpApiSchema.NoContent }),
  /** A person's next message to a chat; its next run starts (M3 S6). */
  HttpApiEndpoint.post('message', `${sessionsBase}/:sessionId/messages`, { params: session, payload: SessionMessagePayload, success: Session }),
  /** Stops a server session's running run; a chat stays open. */
  HttpApiEndpoint.post('stop', `${sessionsBase}/:sessionId/stop`, { params: session, success: Session }),
  /** Ends a chat as complete. */
  HttpApiEndpoint.post('complete', `${sessionsBase}/:sessionId/complete`, { params: session, success: Session })
).middleware(JsonBody).middleware(Authentication) {}
