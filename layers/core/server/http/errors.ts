import { Cause, Effect, Option, SchemaIssue } from 'effect'
import { HttpServerError, HttpServerRequest, HttpServerResponse } from 'effect/http'
import { HttpApiError } from 'effect/http-api'
import { isDomainFailure } from '#layers/core/shared/errors'
import type { DomainFailure } from '#layers/core/shared/errors'
import { DatabaseUnavailable } from '../db/service'

/**
 * Error responses keep the body Nitro's error handler writes for a thrown `createError`,
 * so `$fetch` callers read `data.statusMessage` and `data.code` as before.
 */
export interface ErrorBody {
  error: true
  url: string
  statusCode: number
  statusMessage: string
  message: string
  data?: Record<string, unknown>
}

/** Headers Nitro's error handler adds to every error. */
const ERROR_HEADERS = {
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'content-security-policy': 'script-src \'none\'; frame-ancestors \'none\';',
  'cache-control': 'no-cache'
}

/** An error response for the current request, in Nitro's shape. */
export const errorResponse = (error: { statusCode: number, statusMessage: string, data?: Record<string, unknown>, headers?: Record<string, string> }) =>
  Effect.map(Effect.serviceOption(HttpServerRequest.HttpServerRequest), (request) => {
    const body: ErrorBody = {
      error: true,
      url: Option.match(request, { onNone: () => '', onSome: r => r.originalUrl }),
      statusCode: error.statusCode,
      statusMessage: error.statusMessage,
      message: error.statusMessage,
      ...error.data ? { data: error.data } : {}
    }
    return HttpServerResponse.jsonUnsafe(body, {
      status: error.statusCode,
      // A reason phrase must be printable ASCII (or tab); h3 strips the rest the same way.
      statusText: [...error.statusMessage].filter(c => c === '\t' || (c >= ' ' && c <= '~')).join(''),
      headers: { ...ERROR_HEADERS, ...error.headers }
    })
  })

const MAIL_UNAVAILABLE = 'We couldn\'t send the email. Try again in a minute.'

const withReason = (data: Record<string, unknown>, reason: string | undefined) => reason === undefined ? data : { ...data, reason }

/** The response for a domain failure: today's status, message and `data.code` (and `data.reason`, and a conflict's `data.ids`, when set). */
export function domainErrorResponse(error: DomainFailure) {
  switch (error._tag) {
    case 'NotFound': return errorResponse({ statusCode: 404, statusMessage: error.message, data: { code: error.code } })
    case 'Conflict': return errorResponse({
      statusCode: 409,
      statusMessage: error.message,
      data: error.ids === undefined ? withReason({ code: error.code }, error.reason) : { ...withReason({ code: error.code }, error.reason), ids: error.ids }
    })
    case 'Forbidden': return errorResponse({ statusCode: 403, statusMessage: error.message, data: { code: error.code } })
    case 'Unauthorized': return errorResponse({ statusCode: 401, statusMessage: error.message, data: { code: error.code } })
    case 'Invalid': return errorResponse({ statusCode: 400, statusMessage: error.message, data: { code: error.code } })
    case 'UnsupportedMediaType': return errorResponse({ statusCode: 415, statusMessage: error.message, data: { code: error.code } })
    case 'RateLimited': return errorResponse({ statusCode: 429, statusMessage: error.message, data: withReason({ code: error.code }, error.reason), headers: { 'retry-after': String(error.retryAfterSeconds) } })
    // The provider failed, not the person: no code, as today.
    case 'MailUnavailable': return errorResponse({ statusCode: 503, statusMessage: MAIL_UNAVAILABLE })
  }
}

/**
 * Answers a handler's domain failures with their error responses. Endpoints declare no
 * errors (a declared one would be encoded with its own schema, not the h3 body), so every
 * handler and middleware ends with this.
 */
export const respondErrors = <A, E extends DomainFailure, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A | HttpServerResponse.HttpServerResponse, never, R> =>
  Effect.catch(effect, error => domainErrorResponse(error))

/** Request decode failures that are the client's fault: 400, as zod failures were. */
const CLIENT_DECODE_KINDS = new Set(['Params', 'Headers', 'Query', 'Payload'])

const formatIssues = SchemaIssue.makeFormatterStandardSchemaV1()

/**
 * Answers what the handlers did not: domain failures their own response, decode failures 400 `invalid` with
 * `data.issues` (`{ path, message }`), an unavailable database 503 with Retry-After, unknown paths 404,
 * and anything else a 500 that
 * exposes nothing (the cause is logged).
 */
export const answerUnhandled = (cause: Cause.Cause<unknown>) => {
  if (Cause.hasInterruptsOnly(cause)) {
    return Effect.failCause(cause)
  }
  const error = Cause.squash(cause)
  // A domain failure a handler let through without `respondErrors`: still its own status,
  // and a warning so the handler gets fixed.
  if (isDomainFailure(error)) {
    return Effect.flatMap(
      Effect.sync(() => console.warn(`[knbun] a ${error._tag} reached the API edge without respondErrors`)),
      () => domainErrorResponse(error)
    )
  }
  if (HttpApiError.HttpApiSchemaError.is(error) && CLIENT_DECODE_KINDS.has(error.kind)) {
    const { issues } = formatIssues(error.cause.issue)
    return errorResponse({
      statusCode: 400,
      statusMessage: 'Invalid request',
      data: { code: 'invalid', issues: issues.map(({ path, message }) => ({ path: (path ?? []).map(String), message })) }
    })
  }
  if (error instanceof DatabaseUnavailable) {
    return Effect.flatMap(
      Effect.sync(() => console.error('[knbun] database unavailable', error.cause ?? '(cooling down after a failure)')),
      () => errorResponse({ statusCode: 503, statusMessage: 'Service Unavailable', headers: { 'retry-after': String(Math.max(1, Math.ceil(error.retryAfterSeconds))) } })
    )
  }
  if (HttpServerError.isHttpServerError(error) && error.reason._tag === 'RouteNotFound') {
    return errorResponse({ statusCode: 404, statusMessage: `Cannot find any path matching ${error.reason.request.url.split('?')[0]}.` })
  }
  return Effect.flatMap(
    Effect.sync(() => console.error('[request error] [unhandled]', Cause.pretty(cause))),
    () => errorResponse({ statusCode: 500, statusMessage: 'Server Error' })
  )
}
