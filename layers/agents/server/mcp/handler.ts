import { Cause, Context, Effect, Exit, Layer, ManagedRuntime } from 'effect'
import { HttpRouter, HttpServer } from 'effect/http'
import { Unauthorized } from '#layers/core/shared/errors'
import type { Tokens } from '#layers/auth/server/domain/ports'
import { authenticateToken } from '#layers/auth/server/usecases/tokens'
import { McpUser, mcpServerLayer } from './server'
import type { McpToolServices } from './server'

/** How many MCP sessions live in memory at once (D23); the least recently used idle ones go first. */
export const MAX_MCP_SESSIONS = 1000

const SESSION_HEADER = 'mcp-session-id'

export type McpHandler = ((request: Request) => Promise<Response>) & { dispose: () => Promise<void> }

const jsonRpcError = (status: number, message: string, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify({ jsonrpc: '2.0', error: { code: -32001, message }, id: null }), {
    status,
    headers: { 'content-type': 'application/json', ...headers }
  })

/**
 * Which user opened each session, least recently used first (a `Map` keeps insertion
 * order, and each use moves its entry to the end). At most `max` entries: a dropped one
 * ends that session for us, as McpServer's eviction does.
 */
function sessionOwners(max: number) {
  const owners = new Map<string, string>()
  return {
    /** Whether `userId` opened the session; if so, it counts as just used (another user's attempt does not). */
    isOwner(sessionId: string, userId: string): boolean {
      if (owners.get(sessionId) !== userId) {
        return false
      }
      owners.delete(sessionId)
      owners.set(sessionId, userId)
      return true
    },
    bind(sessionId: string, userId: string): void {
      owners.delete(sessionId)
      owners.set(sessionId, userId)
      for (const oldest of owners.keys()) {
        if (owners.size <= max) {
          break
        }
        owners.delete(oldest)
      }
    }
  }
}

/**
 * The /mcp endpoint as a web handler. Before any MCP code runs it answers a non-POST with
 * 405 and a request without a valid `Authorization: Bearer` token with 401 (cookies are
 * never accepted here). Then one long-lived McpServer (Streamable HTTP, sessions in memory,
 * D23) serves the request as the token's user: every tool acts as the user of the token on
 * that request. A session only serves the user who opened it: a session id with no recorded
 * owner, or another user's, gets 404 before reaching McpServer. Pass the app runtime's
 * `memoMap` so the services are shared with it.
 */
export function makeMcpHandler<E>(
  services: Layer.Layer<McpToolServices | Tokens, E>,
  options: { memoMap?: Layer.MemoMap, maxSessions?: number } = {}
): McpHandler {
  const maxSessions = options.maxSessions ?? MAX_MCP_SESSIONS
  const runtime = ManagedRuntime.make(services, { memoMap: options.memoMap })
  const app = mcpServerLayer({ maxSessions }).pipe(
    Layer.provide(services),
    Layer.provide(HttpServer.layerServices)
  )
  const { handler, dispose } = HttpRouter.toWebHandler(app, { disableLogger: true, memoMap: runtime.memoMap })
  const serve = handler as (request: Request, context: Context.Context<McpUser>) => Promise<Response>
  const owners = sessionOwners(maxSessions)

  const handle = async (request: Request): Promise<Response> => {
    // No server-initiated stream (GET) and no client-ended sessions (DELETE): see D23.
    if (request.method !== 'POST') {
      return jsonRpcError(405, 'Method not allowed', { allow: 'POST' })
    }
    const token = /^Bearer\s+(\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1] ?? ''
    const authenticated = await runtime.runPromiseExit(authenticateToken(token))
    if (Exit.isFailure(authenticated)) {
      const error = Cause.squash(authenticated.cause)
      if (error instanceof Unauthorized) {
        return jsonRpcError(401, error.message, { 'www-authenticate': 'Bearer realm="knbun"' })
      }
      await runtime.runPromise(Effect.logError('[mcp] authentication failed', authenticated.cause))
      return jsonRpcError(500, 'Internal error')
    }
    const userId = authenticated.value
    const sessionId = request.headers.get(SESSION_HEADER)
    if (sessionId !== null && !owners.isOwner(sessionId, userId)) {
      return jsonRpcError(404, 'Session not found')
    }
    const response = await serve(request, Context.make(McpUser, { userId }))
    const opened = response.headers.get(SESSION_HEADER)
    // A new session (from initialize, even one sent inside another session) belongs to this user.
    if (opened !== null && opened !== sessionId) {
      owners.bind(opened, userId)
    }
    return response
  }

  return Object.assign(handle, {
    dispose: async () => {
      await dispose()
      await runtime.dispose()
    }
  })
}
