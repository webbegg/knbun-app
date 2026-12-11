import type { EventHandler, EventHandlerRequest, H3Event } from 'h3'
import { ZodError } from 'zod'
import { DomainError } from '#layers/core/shared/errors'
import type { DomainErrorCode } from '#layers/core/shared/errors'
import { parseJsonBody } from '#layers/core/server/http/json-body'

const STATUS: Record<DomainErrorCode, number> = {
  invalid: 400,
  unauthorized: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  unsupported_media_type: 415,
  rate_limited: 429
}

/**
 * The API edge: runs a handler and maps domain and validation errors to HTTP errors.
 * Anything else stays a 500 with no internal details exposed.
 */
export function defineApiHandler<T>(handler: (event: H3Event) => Promise<T>): EventHandler<EventHandlerRequest, Promise<T>> {
  return defineEventHandler(async (event) => {
    await ensureDbReady()
    try {
      return await handler(event)
    } catch (error) {
      if (error instanceof DomainError) {
        if (error.retryAfterSeconds) {
          setResponseHeader(event, 'retry-after', error.retryAfterSeconds)
        }
        throw createError({ statusCode: STATUS[error.code], statusMessage: error.message, data: { code: error.code } })
      }
      if (error instanceof ZodError) {
        throw createError({ statusCode: 400, statusMessage: 'Invalid request', data: { code: 'invalid', issues: error.issues } })
      }
      throw error
    }
  })
}

/**
 * Reads a JSON-only body and parses it with a zod-compatible schema.
 * Non-JSON becomes 415 and schema failures become 400 via defineApiHandler.
 */
export async function readValidated<T>(event: H3Event, schema: { parse: (data: unknown) => T }): Promise<T> {
  const contentType = getRequestHeader(event, 'content-type')
  // Only read the body once it is known to be JSON, so h3 never parses a form payload.
  const isJson = contentType?.split(';')[0]?.trim().toLowerCase() === 'application/json'
  return parseJsonBody(contentType, isJson ? await readBody(event) : undefined, schema)
}
