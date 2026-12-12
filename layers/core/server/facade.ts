import { Cause, Effect, Exit } from 'effect'
import { DomainError } from '#layers/core/shared/errors'
import type { DomainErrorCode } from '#layers/core/shared/errors'

const CODES: Partial<Record<string, DomainErrorCode>> = {
  NotFound: 'not_found',
  Conflict: 'conflict',
  Forbidden: 'forbidden',
  Unauthorized: 'unauthorized',
  Invalid: 'invalid',
  UnsupportedMediaType: 'unsupported_media_type',
  RateLimited: 'rate_limited'
}

/** The DomainError Promise callers know for a tagged failure; anything else unchanged. */
function toDomainError(error: unknown): unknown {
  const tagged = error as { _tag?: string, message?: string, retryAfterSeconds?: number }
  const code = tagged._tag === undefined ? undefined : CODES[tagged._tag]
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
