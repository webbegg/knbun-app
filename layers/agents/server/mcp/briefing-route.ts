import { Cause, Effect, Exit } from 'effect'
import { Invalid, NotFound, Unauthorized } from '#layers/core/shared/errors'
import { DatabaseUnavailable } from '#layers/core/server/db/service'
import { RateLimiters } from '#layers/core/server/http/request-context'
import { liveUpdatesOn } from '#layers/core/server/realtime/live-updates'
import type { App } from '#layers/core/server/app'
import { authenticateToken } from '#layers/auth/server/usecases/tokens'
import { briefingFor } from '../usecases/briefing'
import { authorizeSessionCall } from '../usecases/sessions'
import { MCP_AUTH_FAILURES_PER_IP, MCP_REQUESTS_PER_USER } from './handler'
import { load } from './tooling'

const text = (status: number, body: string, headers: Record<string, string> = {}) =>
  new Response(body, { status, headers: { 'content-type': 'text/plain; charset=utf-8', ...headers } })
const retryAfter = (ms: number) => ({ 'retry-after': String(Math.max(1, Math.ceil(ms / 1000))) })

/** What a refused request answers, before anything else runs. */
class Refused {
  constructor(readonly response: Response) {}
}

/**
 * `GET /agent/briefing?issue=AR-12` (M2 S8, D11): the briefing as Markdown, for a
 * SessionStart hook. Bearer tokens only, like `/mcp`: a browser `Origin` is refused, failed
 * token checks count against the caller's address and requests against the user's `/mcp`
 * budget, and a session token works only while its session is open (each call recorded).
 */
export async function serveBriefing(runtime: App['runtime'], request: Request, client: { ip?: string } = {}): Promise<Response> {
  if (request.method !== 'GET') {
    return text(405, 'Method not allowed', { allow: 'GET' })
  }
  if (request.headers.has('origin')) {
    return text(403, 'Browsers may not call this endpoint')
  }
  const token = /^Bearer\s+(\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1] ?? ''
  const issue = new URL(request.url).searchParams.get('issue')?.trim() ?? ''

  const exit = await runtime.runPromiseExit(Effect.gen(function* () {
    const limiters = yield* RateLimiters
    const authenticated = yield* authenticateToken(token).pipe(Effect.catchTag('Unauthorized', (error) => {
      const guess = limiters.get('mcp-auth-failures', MCP_AUTH_FAILURES_PER_IP).consume(client.ip ?? 'unknown')
      return Effect.fail(guess.ok ? error : new Refused(text(429, 'Too many requests', retryAfter(guess.retryAfterMs))))
    }))
    const allowed = limiters.get('mcp-requests', MCP_REQUESTS_PER_USER).consume(authenticated.userId)
    if (!allowed.ok) {
      return yield* Effect.fail(new Refused(text(429, 'Too many requests', retryAfter(allowed.retryAfterMs))))
    }
    if (authenticated.sessionId !== null) {
      yield* authorizeSessionCall(authenticated.sessionId).pipe(Effect.provide(liveUpdatesOn(null)))
    }
    if (!issue) {
      return yield* new Invalid({ message: 'Pass ?issue=, e.g. ?issue=AR-12' })
    }
    const { slug } = yield* load(authenticated.userId)
    return yield* briefingFor(authenticated.userId, slug, { issue }, { sessionId: authenticated.sessionId })
  }))

  if (Exit.isSuccess(exit)) {
    return new Response(exit.value, { status: 200, headers: { 'content-type': 'text/markdown; charset=utf-8' } })
  }
  const error = Cause.squash(exit.cause)
  if (error instanceof Refused) {
    return error.response
  }
  if (error instanceof Unauthorized) {
    return text(401, error.message, { 'www-authenticate': 'Bearer realm="knbun"' })
  }
  if (error instanceof NotFound) {
    return text(404, error.message)
  }
  if (error instanceof Invalid) {
    return text(400, error.message)
  }
  if (error instanceof DatabaseUnavailable) {
    return text(503, 'Service unavailable', retryAfter(error.retryAfterSeconds * 1000))
  }
  await runtime.runPromise(Effect.logError('[briefing] request failed', exit.cause))
  return text(500, 'Internal error')
}
