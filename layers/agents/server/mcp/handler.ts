import { Cause, Context, Effect, Exit, Layer, ManagedRuntime } from 'effect'
import { HttpRouter, HttpServer } from 'effect/http'
import { Unauthorized } from '#layers/core/shared/errors'
import { DatabaseUnavailable } from '#layers/core/server/db/service'
import { RateLimiters } from '#layers/core/server/http/request-context'
import type { RateLimiter } from '#layers/core/server/http/rate-limit'
import type { Tokens } from '#layers/auth/server/domain/ports'
import { authenticateToken } from '#layers/auth/server/usecases/tokens'
import { liveUpdatesOn } from '#layers/core/server/realtime/live-updates'
import { authorizeSessionCall } from '../usecases/sessions'
import { serverSessionTools } from '../../shared/sessions'
import type { ServerSessionKind } from '../../shared/sessions'
import { McpUser, mcpServerLayer } from './server'
import type { McpToolServices } from './server'

/**
 * How many session bindings (session → owner) the handler keeps, so how many sessions live
 * at once (D23); the least recently used go first. McpServer's own `maxSessions` is twice
 * this, a backstop for initializes in flight.
 */
export const MAX_MCP_BINDINGS = 1000

/** How many of those one user may hold (D23); their 17th ends their own least recently used. */
export const MAX_MCP_BINDINGS_PER_USER = 16

/** The largest request body /mcp reads (413 past it): tool arguments are small JSON. */
export const MAX_MCP_BODY_BYTES = 1024 * 1024

/** Requests per user (all their tokens and sessions), 10 a second on average. */
export const MCP_REQUESTS_PER_USER = { max: 600, windowMs: 60 * 1000 }

/** Failed token checks per address, against guessing; a valid token from it counts nothing. */
export const MCP_AUTH_FAILURES_PER_IP = { max: 30, windowMs: 15 * 60 * 1000 }

const SESSION_HEADER = 'mcp-session-id'

/** `client.ip` keys the per-address limit (the route passes `requestIp(event)`). */
export type McpHandler = ((request: Request, client?: { ip?: string }) => Promise<Response>) & { dispose: () => Promise<void> }

const retryAfter = (seconds: number) => ({ 'retry-after': String(Math.max(1, Math.ceil(seconds))) })

/** Whether the request's content-length is over `max` (a missing or garbled one is not). */
const declaresMoreThan = (request: Request, max: number) => Number(request.headers.get('content-length') ?? 0) > max

/** The request with its body read, or null once the streamed body passes `max` bytes. */
async function withBodyAtMost(request: Request, max: number): Promise<Request | null> {
  const chunks: Uint8Array[] = []
  let size = 0
  const reader = request.body?.getReader()
  while (reader) {
    const { done, value } = await reader.read()
    if (done) {
      break
    }
    size += value.byteLength
    if (size > max) {
      await reader.cancel()
      return null
    }
    chunks.push(value)
  }
  const body = new Uint8Array(size)
  let at = 0
  for (const chunk of chunks) {
    body.set(chunk, at)
    at += chunk.byteLength
  }
  return new Request(request.url, { method: request.method, headers: request.headers, body })
}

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
  /** Drops the user's own oldest sessions until they hold at most `perUser - extra` (in flight included). */
  const dropOwn = (userId: string, extra: number): DroppedSession[] => {
    const dropped: DroppedSession[] = []
    let own: string | undefined
    while (countOf(userId) + extra > perUser && (own = oldestOf(userId)) !== undefined) {
      dropped.push(drop(own))
    }
    return dropped
  }
  /** Drops the oldest sessions of anyone until the map is within its bound. */
  const dropOldest = (): DroppedSession[] => {
    const dropped: DroppedSession[] = []
    let oldest: string | undefined
    while (owners.size > max && (oldest = owners.keys().next().value) !== undefined) {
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
    /**
     * Before forwarding an initialize: makes room among the user's own sessions only (McpServer
     * may still refuse it, which must cost no one else anything), and counts it as in flight.
     */
    reserve(userId: string): DroppedSession[] {
      const dropped = dropOwn(userId, 1)
      opening.set(userId, (opening.get(userId) ?? 0) + 1)
      openingTotal++
      return dropped
    },
    /**
     * After that initialize: binds the session it opened, if any, then trims the user's own
     * excess (concurrent initializes) and, only when a session opened, the global excess.
     */
    settle(userId: string, opened: { sessionId: string, protocol: string | null } | null): DroppedSession[] {
      const left = (opening.get(userId) ?? 1) - 1
      if (left > 0) {
        opening.set(userId, left)
      } else {
        opening.delete(userId)
      }
      openingTotal--
      if (opened === null) {
        return dropOwn(userId, 0)
      }
      owners.delete(opened.sessionId)
      owners.set(opened.sessionId, { userId, protocol: opened.protocol })
      return [...dropOwn(userId, 0), ...dropOldest()]
    },
    /** Bindings and initializes in flight, for tests. */
    get size() {
      return { bindings: owners.size, opening: openingTotal }
    }
  }
}

/**
 * For a server session's token: a `tools/call` of a tool outside the list for the session's
 * `kind` (`serverSessionTools`: an evaluation also has the idea tools) answered as a tool
 * error (nothing runs), or null to go on. A batch holding one is refused whole.
 */
export async function outOfScopeCall(request: Request, kind: ServerSessionKind): Promise<Response | null> {
  const allowed: ReadonlySet<string> = new Set(serverSessionTools(kind))
  let body: unknown
  try {
    body = await request.clone().json()
  } catch {
    return null
  }
  const toolName = (message: unknown) => {
    const params = (message as { params?: unknown }).params
    const name = typeof params === 'object' && params !== null ? (params as { name?: unknown }).name : undefined
    return typeof name === 'string' ? name : null
  }
  const outside = (message: unknown) => typeof message === 'object' && message !== null
    && (message as { method?: unknown }).method === 'tools/call' && !allowed.has(toolName(message) ?? '')
  if (Array.isArray(body)) {
    return body.some(outside) ? jsonRpcError(403, 'A tool in this batch is not available to knbun\'s own agent') : null
  }
  if (!outside(body)) {
    return null
  }
  const id = (body as { id?: unknown }).id
  const writes = [allowed.has('create_doc') ? 'create documents' : null, allowed.has('add_card') ? 'add cards to boards' : null].filter(w => w !== null)
  const may = writes.length === 0 ? 'read, report on its session and attach artifacts' : `read, report on its session, attach artifacts, ${writes.join(' and ')}`
  const text = `The tool ${toolName(body) ?? '(unnamed)'} is not available to knbun's own agent. It may ${may}.`
  return new Response(JSON.stringify({ jsonrpc: '2.0', id: id ?? null, result: { content: [{ type: 'text', text }], isError: true } }), {
    status: 200,
    headers: { 'content-type': 'application/json' }
  })
}

/** Whether the request is a single JSON-RPC `tools/list`. */
async function isToolsList(request: Request): Promise<boolean> {
  try {
    const body = await request.clone().json() as { method?: unknown } | null
    return body !== null && !Array.isArray(body) && body.method === 'tools/list'
  } catch {
    return false
  }
}

/**
 * McpServer's `tools/list` answer for a server session's token, keeping only the tools of its
 * `kind` (backlog B1): its agent is not shown tools /mcp would refuse. Anything else (an error,
 * a non-JSON answer) is passed on as it is; the calls stay refused by `outOfScopeCall` either way.
 */
export async function scopedToolList(response: Response, kind: ServerSessionKind): Promise<Response> {
  if (!/^application\/json\b/i.test(response.headers.get('content-type') ?? '')) return response
  const text = await response.text()
  const passOn = () => new Response(text, { status: response.status, headers: response.headers })
  let body: { result?: { tools?: unknown } }
  try {
    body = JSON.parse(text)
  } catch {
    return passOn()
  }
  if (!Array.isArray(body?.result?.tools)) return passOn()
  const allowed: ReadonlySet<string> = new Set(serverSessionTools(kind))
  body.result.tools = body.result.tools.filter(tool => allowed.has((tool as { name?: unknown }).name as string))
  const headers = new Headers(response.headers)
  headers.delete('content-length')
  return new Response(JSON.stringify(body), { status: response.status, headers })
}

/**
 * Whether McpServer would take the request (sent without a session id) as an initialize
 * that opens a session: its transport checks pass and the body is a single JSON-RPC
 * `initialize` with an id. Only then may its sender's own sessions make room for it.
 */
export async function isInitialize(request: Request): Promise<boolean> {
  const accept = request.headers.get('accept') ?? ''
  if (request.headers.has('origin')
    || !/^application\/json\b/i.test(request.headers.get('content-type') ?? '')
    || !accept.includes('application/json') || !accept.includes('text/event-stream')) {
    return false
  }
  try {
    const body = await request.clone().json() as { jsonrpc?: unknown, method?: unknown, id?: unknown } | null
    return body !== null && !Array.isArray(body) && body.jsonrpc === '2.0' && body.method === 'initialize'
      && (typeof body.id === 'string' || typeof body.id === 'number')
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
 * `maxBindingsPerUser` sessions and all users `maxBindings`; a session pushed out is ended
 * inside McpServer too (an internal DELETE). Before an initialize is forwarded only the
 * sender's own sessions make room; the global bound is enforced once a session has opened,
 * so a refused request never costs another user anything, and McpServer's own bound
 * (twice ours) only absorbs initializes in flight. Pass the app runtime's `memoMap` so the services are
 * shared with it.
 */
export function makeMcpHandler<E>(
  services: Layer.Layer<McpToolServices | Tokens | RateLimiters, E>,
  options: {
    memoMap?: Layer.MemoMap
    maxBindings?: number
    maxBindingsPerUser?: number
    maxBodyBytes?: number
    requestsPerUser?: { max: number, windowMs: number }
    authFailuresPerIp?: { max: number, windowMs: number }
    /** Test seam: awaited after an initialize is reserved, before McpServer serves it. */
    beforeForward?: () => Promise<void>
  } = {}
): McpHandler {
  const maxBindings = options.maxBindings ?? MAX_MCP_BINDINGS
  const runtime = ManagedRuntime.make(services, { memoMap: options.memoMap })
  const app = mcpServerLayer({ maxSessions: maxBindings * 2 }).pipe(
    Layer.provide(services),
    Layer.provide(HttpServer.layerServices)
  )
  const { handler, dispose } = HttpRouter.toWebHandler(app, { disableLogger: true, memoMap: runtime.memoMap })
  const serve = handler as (request: Request, context: Context.Context<McpUser>) => Promise<Response>
  const owners = sessionOwners(maxBindings, options.maxBindingsPerUser ?? MAX_MCP_BINDINGS_PER_USER)

  const endSession = async ({ sessionId, protocol, userId }: DroppedSession, withProtocol: boolean) => {
    const headers: Record<string, string> = { [SESSION_HEADER]: sessionId }
    if (withProtocol && protocol !== null) {
      headers['mcp-protocol-version'] = protocol
    }
    const response = await serve(new Request('http://localhost/mcp', { method: 'DELETE', headers }), Context.make(McpUser, { userId, sessionId: null }))
    return response.status === 204 || response.status === 404 ? null : response.status
  }
  /**
   * Ends dropped sessions inside McpServer, as their owner's DELETE would (once more without
   * the protocol header if McpServer objects to it). Never rejects: a failure is logged and
   * the session is left to McpServer's backstop.
   */
  const terminate = (dropped: ReadonlyArray<DroppedSession>) => Promise.all(dropped.map(async (session) => {
    try {
      const status = await endSession(session, true) ?? await endSession(session, false)
      if (status !== null) {
        await runtime.runPromise(Effect.logWarning(`[mcp] ending a dropped session answered ${status}`))
      }
    } catch (error) {
      await runtime.runPromise(Effect.logWarning('[mcp] ending a dropped session failed', error)).catch(() => {})
    }
  }))

  let limiters: Promise<{ requests: RateLimiter, authFailures: RateLimiter }> | undefined
  const limits = () => limiters ??= runtime.runPromise(Effect.gen(function* () {
    const registry = yield* RateLimiters
    return {
      requests: registry.get('mcp-requests', options.requestsPerUser ?? MCP_REQUESTS_PER_USER),
      authFailures: registry.get('mcp-auth-failures', options.authFailuresPerIp ?? MCP_AUTH_FAILURES_PER_IP)
    }
  })).catch((error: unknown) => {
    limiters = undefined
    throw error
  })
  const maxBodyBytes = options.maxBodyBytes ?? MAX_MCP_BODY_BYTES

  const handle = async (received: Request, client: { ip?: string } = {}): Promise<Response> => {
    // No server-initiated stream (GET) and no client-ended sessions (DELETE): see D23.
    if (received.method !== 'POST') {
      return jsonRpcError(405, 'Method not allowed', { allow: 'POST' })
    }
    if (declaresMoreThan(received, maxBodyBytes)) {
      return jsonRpcError(413, 'Request body too large')
    }
    let limit: Awaited<ReturnType<typeof limits>>
    try {
      limit = await limits()
    } catch (error) {
      await runtime.runPromise(Effect.logError('[mcp] rate limiters unavailable', error)).catch(() => {})
      return jsonRpcError(500, 'Internal error')
    }
    // The token is checked before the body is read, so only its holder costs a read.
    const token = /^Bearer\s+(\S+)$/i.exec(received.headers.get('authorization') ?? '')?.[1] ?? ''
    const authenticated = await runtime.runPromiseExit(authenticateToken(token))
    if (Exit.isFailure(authenticated)) {
      const error = Cause.squash(authenticated.cause)
      if (error instanceof Unauthorized) {
        // Only failures count, so a valid token always gets in, whoever shares its address.
        const guess = limit.authFailures.consume(client.ip ?? 'unknown')
        return guess.ok
          ? jsonRpcError(401, error.message, { 'www-authenticate': 'Bearer realm="knbun"' })
          : jsonRpcError(429, 'Too many requests', retryAfter(guess.retryAfterMs / 1000))
      }
      if (error instanceof DatabaseUnavailable) {
        return jsonRpcError(503, 'Service unavailable', retryAfter(error.retryAfterSeconds))
      }
      await runtime.runPromise(Effect.logError('[mcp] authentication failed', authenticated.cause))
      return jsonRpcError(500, 'Internal error')
    }
    const { userId, sessionId: agentSession } = authenticated.value
    const allowed = limit.requests.consume(userId)
    if (!allowed.ok) {
      return jsonRpcError(429, 'Too many requests', retryAfter(allowed.retryAfterMs / 1000))
    }
    // A session token works only while its session is open; each call is recorded first (M2 S3, D14).
    let serverSession: ServerSessionKind | null = null
    if (agentSession !== null) {
      const authorized = await runtime.runPromiseExit(authorizeSessionCall(agentSession).pipe(Effect.provide(liveUpdatesOn(null))))
      if (Exit.isFailure(authorized)) {
        const error = Cause.squash(authorized.cause)
        if (error instanceof Unauthorized) {
          return jsonRpcError(401, error.message, { 'www-authenticate': 'Bearer realm="knbun"' })
        }
        if (error instanceof DatabaseUnavailable) {
          return jsonRpcError(503, 'Service unavailable', retryAfter(error.retryAfterSeconds))
        }
        await runtime.runPromise(Effect.logError('[mcp] session check failed', authorized.cause))
        return jsonRpcError(500, 'Internal error')
      }
      serverSession = authorized.value.kind === 'external' ? null : authorized.value.kind
    }
    const user = Context.make(McpUser, { userId, sessionId: agentSession })
    const request = await withBodyAtMost(received, maxBodyBytes)
    if (request === null) {
      return jsonRpcError(413, 'Request body too large')
    }
    const sessionId = request.headers.get(SESSION_HEADER)
    if (sessionId !== null && !owners.isOwner(sessionId, userId)) {
      return jsonRpcError(404, 'Session not found')
    }
    // knbun's own agent may call only its scoped tools (M3 D4), whatever its SDK allows.
    if (serverSession !== null) {
      const refused = await outOfScopeCall(request, serverSession)
      if (refused !== null) {
        return refused
      }
    }
    if (serverSession !== null && sessionId !== null && await isToolsList(request)) {
      return scopedToolList(await serve(request, user), serverSession)
    }
    if (sessionId !== null || !(await isInitialize(request))) {
      return serve(request, user)
    }
    let opened: { sessionId: string, protocol: string | null } | null = null
    const dropped = owners.reserve(userId)
    try {
      await terminate(dropped)
      await options.beforeForward?.()
      const response = await serve(request, user)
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
