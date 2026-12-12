import { Context } from 'effect'
import { HttpApi, HttpApiMiddleware } from 'effect/http-api'
import type { HttpApiGroup } from 'effect/http-api'
import type { H3Event } from 'h3'

/**
 * The Nitro request being served, for what still needs h3 (the session cookie, the client
 * address). Server-only at runtime; defined here so shared middleware can require it.
 */
export class CurrentEvent extends Context.Service<CurrentEvent, H3Event>()('knbun/core/CurrentEvent') {}

/**
 * Every endpoint with a body accepts only `application/json` (else 415). This blocks
 * cross-site form posts: a browser cannot send JSON cross-origin without a CORS preflight,
 * which this API never grants.
 *
 * Order: an endpoint's middleware runs last-added first, and `finishApi` adds this one
 * after every group's. A group behind `Authentication` lists `JsonBody` before it
 * (`.middleware(JsonBody).middleware(Authentication)`), so the session is checked first and
 * an anonymous caller gets 401, never 415, as the old routes answered. A middleware is
 * kept once, at its first position, so `finishApi` adding it again changes nothing.
 *
 * Errors are never declared on endpoints or middleware: a declared error would be encoded
 * with its own schema, not the h3 body. Handlers answer domain failures with
 * `respondErrors` (core/server/http/errors.ts).
 */
export class JsonBody extends HttpApiMiddleware.Service<JsonBody>()('knbun/core/JsonBody') {}

/**
 * The rules every knbun API follows; call it after the last group is added. JSON-only
 * bodies (`JsonBody`), and every decode issue reported at once, as zod did.
 */
export function finishApi<Id extends string, Groups extends HttpApiGroup.Constraint>(api: HttpApi.HttpApi<Id, Groups>) {
  return api.middleware(JsonBody).annotate(HttpApi.ParseOptions, { errors: 'all' })
}
