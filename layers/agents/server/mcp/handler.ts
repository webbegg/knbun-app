import { Cause, Context, Effect, Exit, Layer, ManagedRuntime } from 'effect'
import { HttpRouter, HttpServer } from 'effect/http'
import { Unauthorized } from '#layers/core/shared/errors'
import type { Tokens } from '#layers/auth/server/domain/ports'
import { authenticateToken } from '#layers/auth/server/usecases/tokens'
import { McpUser, mcpServerLayer } from './server'
import type { McpToolServices } from './server'

/** How many MCP sessions live in memory at once (D23); the least recently used go first. */
export const MAX_MCP_SESSIONS = 1000

/** How many of those one user may hold (D23); their 17th ends their own least recently used. */
export const MAX_MCP_SESSIONS_PER_USER = 16

const SESSION_HEADER = 'mcp-session-id'

export type McpHandler = ((request: Request) => Promise<Response>) & { dispose: () => Promise<void> }

const jsonRpcError = (status: number, message: string, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify({ jsonrpc: '2.0', error: { code: -32001, message }, id: null }), {
    status,
    headers: { 'content-type': 'application/json', ...headers }
  })

interface Binding {
  userId: string
  /** The negotiated protocol version, sent again when the session is ended. */
  protocol: string | null
}

export interface DroppedSession extends Binding {
  sessionId: string
}

/**
 * Which user opened each session, least recently used first (a `Map` keeps insertion
 * order, and each use moves its entry to the end). At most `max` bindings, and `perUser`
 * per user, counting initializes still in flight. Whatever it drops, the caller must end
 * inside McpServer.
 */
export function sessionOwners(max: number, perUser: number) {
  const owners = new Map<string, Binding>()
  const opening = new Map<string, number>()
  let openingTotal = 0

  const countOf = (userId: string) => {
    let count = opening.get(userId) ?? 0
    for (const binding of owners.values()) {
      if (binding.userId === userId) {
        count++
      }
    }
    return count
  }
  const drop = (sessionId: string): DroppedSession => {
    const binding = owners.get(sessionId)!
    owners.delete(sessionId)
    return { sessionId, ...binding }
  }
  const oldestOf = (userId: string) => [...owners].find(([, binding]) => binding.userId === userId)?.[0]
  /** Drops until `userId` can hold one more session (own oldest first) and the map has room for `extra` more. */
  const makeRoom = (userId: string, extra: number): DroppedSession[] => {
    const dropped: DroppedSession[] = []
    let own: string | undefined
    while (countOf(userId) + extra > perUser && (own = oldestOf(userId)) !== undefined) {
      dropped.push(drop(own))
    }
    // Still over the cap means all of this user's are in flight: `settle` trims their own
    // excess afterwards, so a burst from one user never pushes out another user's session.
    if (countOf(userId) + extra > perUser) {
      return dropped
    }
    let oldest: string | undefined
    while (owners.size + openingTotal + extra > max && (oldest = owners.keys().next().value) !== undefined) {
      dropped.push(drop(oldest))
    }
    return dropped
  }

  return {
    /** Whether `userId` opened the session; if so, it counts as just used (another user's attempt does not). */
    isOwner(sessionId: string, userId: string): boolean {
      const binding = owners.get(sessionId)
      if (binding?.userId !== userId) {
        return false
      }
      owners.delete(sessionId)
      owners.set(sessionId, binding)
      return true
    },
    /** Before forwarding an initialize: makes room for the session it may open, and counts it as in flight. */
    reserve(userId: string): DroppedSession[] {
      const dropped = makeRoom(userId, 1)
      opening.set(userId, (opening.get(userId) ?? 0) + 1)
      openingTotal++
      return dropped
    },
    /** After that initialize: binds the session it opened, if any, and trims what concurrent ones overshot. */
    settle(userId: string, opened: { sessionId: string, protocol: string | null } | null): DroppedSession[] {
      const left = (opening.get(userId) ?? 1) - 1
      if (left > 0) {
        opening.set(userId, left)
      } else {
        opening.delete(userId)
      }
      openingTotal--
      if (opened !== null) {
        owners.delete(opened.sessionId)
        owners.set(opened.sessionId, { userId, protocol: opened.protocol })
      }
      return makeRoom(userId, 0)
    }
  }
}

/** Whether the body is a single JSON-RPC initialize request (what may open a session). */
async function isInitialize(request: Request): Promise<boolean> {
  try {
    const body = await request.clone().json() as { jsonrpc?: unknown, method?: unknown } | null
    return body !== null && !Array.isArray(body) && body.jsonrpc === '2.0' && body.method === 'initialize'
  } catch {
    return false
  }
}

/**
 * The /mcp endpoint as a web handler. Before any MCP code runs it answers a non-POST with
 * 405 and a request without a valid `Authorization: Bearer` token with 401 (cookies are
 * never accepted here). Then one long-lived McpServer (Streamable HTTP, sessions in memory,
 * D23) serves the request as the token's user: every tool acts as the user of the token on
 * that request. A session only serves the user who opened it: a session id with no recorded
 * owner, or another user's, gets 404 before reaching McpServer. Each user holds at most
 * `maxSessionsPerUser` sessions and all users `maxSessions`; a session pushed out is ended
 * inside McpServer too (an internal DELETE), and room is made before an initialize is
 * forwarded, so McpServer's own bound (twice ours) is only a backstop and one user's
 * sessions never push out another's. Pass the app runtime's `memoMap` so the services are
 * shared with it.
 */
export function makeMcpHandler<E>(
  services: Layer.Layer<McpToolServices | Tokens, E>,
  options: { memoMap?: Layer.MemoMap, maxSessions?: number, maxSessionsPerUser?: number } = {}
): McpHandler {
  const maxSessions = options.maxSessions ?? MAX_MCP_SESSIONS
  const runtime = ManagedRuntime.make(services, { memoMap: options.memoMap })
  const app = mcpServerLayer({ maxSessions: maxSessions * 2 }).pipe(
    Layer.provide(services),
    Layer.provide(HttpServer.layerServices)
  )
  const { handler, dispose } = HttpRouter.toWebHandler(app, { disableLogger: true, memoMap: runtime.memoMap })
  const serve = handler as (request: Request, context: Context.Context<McpUser>) => Promise<Response>
  const owners = sessionOwners(maxSessions, options.maxSessionsPerUser ?? MAX_MCP_SESSIONS_PER_USER)

  /** Ends dropped sessions inside McpServer, as their owner's DELETE would. */
  const terminate = (dropped: ReadonlyArray<DroppedSession>) => Promise.all(dropped.map(async ({ sessionId, protocol, userId }) => {
    const headers: Record<string, string> = { [SESSION_HEADER]: sessionId }
    if (protocol !== null) {
      headers['mcp-protocol-version'] = protocol
    }
    const response = await serve(new Request('http://localhost/mcp', { method: 'DELETE', headers }), Context.make(McpUser, { userId }))
    if (response.status !== 204 && response.status !== 404) {
      await runtime.runPromise(Effect.logWarning(`[mcp] ending a dropped session answered ${response.status}`))
    }
  }))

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
    if (sessionId !== null || !(await isInitialize(request))) {
      return serve(request, Context.make(McpUser, { userId }))
    }
    await terminate(owners.reserve(userId))
    let opened: { sessionId: string, protocol: string | null } | null = null
    try {
      const response = await serve(request, Context.make(McpUser, { userId }))
      const id = response.headers.get(SESSION_HEADER)
      opened = id === null ? null : { sessionId: id, protocol: response.headers.get('mcp-protocol-version') }
      return response
    } finally {
      await terminate(owners.settle(userId, opened))
    }
  }

  return Object.assign(handle, {
    dispose: async () => {
      await dispose()
      await runtime.dispose()
    }
  })
}
