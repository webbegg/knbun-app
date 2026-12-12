import { Cause, Effect, Exit } from 'effect'
import { DomainError } from '#layers/core/shared/errors'
import type { DomainErrorCode } from '#layers/core/shared/errors'

const CODES = new Map<string, DomainErrorCode>([
  ['NotFound', 'not_found'],
  ['Conflict', 'conflict'],
  ['Forbidden', 'forbidden'],
  ['Unauthorized', 'unauthorized'],
  ['Invalid', 'invalid'],
  ['UnsupportedMediaType', 'unsupported_media_type'],
  ['RateLimited', 'rate_limited']
])

/** The DomainError Promise callers know for a tagged failure; anything else (even null) unchanged. */
function toDomainError(error: unknown): unknown {
  if (typeof error !== 'object' || error === null) {
    return error
  }
  const tagged = error as { _tag?: unknown, message?: string, retryAfterSeconds?: number }
  const code = typeof tagged._tag === 'string' ? CODES.get(tagged._tag) : undefined
  return code ? new DomainError(code, tagged.message ?? '', tagged.retryAfterSeconds) : error
}

/**
 * Runs a converted use-case for a not-yet-converted Promise caller (D11), with its
 * services already provided. Domain failures reject as `DomainError`, so the old API edge
 * and tests read `code` as before; defects reject with the thrown error. Removed in T11.
 */
export async function runFacade<A, E>(effect: Effect.Effect<A, E>): Promise<A> {
  const exit = await Effect.runPromiseExit(effect)
  if (Exit.isSuccess(exit)) {
    return exit.value
  }
  throw toDomainError(Cause.squash(exit.cause))
}
