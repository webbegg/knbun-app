import type { EventHandler, EventHandlerRequest, H3Event } from 'h3'
import { ZodError } from 'zod'
import { DomainError } from '#layers/core/shared/errors'
import type { DomainErrorCode } from '#layers/core/shared/errors'

const STATUS: Record<DomainErrorCode, number> = {
  invalid: 400,
  unauthorized: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409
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
        throw createError({ statusCode: STATUS[error.code], statusMessage: error.message, data: { code: error.code } })
      }
      if (error instanceof ZodError) {
        throw createError({ statusCode: 400, statusMessage: 'Invalid request', data: { code: 'invalid', issues: error.issues } })
      }
      throw error
    }
  })
}

/** Parses a JSON body with a zod-compatible schema; failures become 400s via defineApiHandler. */
export function readValidated<T>(event: H3Event, schema: { parse: (data: unknown) => T }): Promise<T> {
  return readValidatedBody(event, body => schema.parse(body))
}
