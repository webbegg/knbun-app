import { Effect } from 'effect'
import { RateLimited } from '#layers/core/shared/errors'
import { RateLimiters } from '#layers/core/server/http/request-context'

/** Signup attempts per IP address: each account created also sends an email. */
export const SIGNUP_LIMIT = { max: 10, windowMs: 60 * 60 * 1000 }
/**
 * Failed logins, against password guessing; successful logins don't count. Per account and
 * address, so someone sharing your network can't lock you out with a few wrong passwords,
 * plus a looser cap per address, so one machine can't try many accounts.
 */
export const LOGIN_FAILURES_PER_ACCOUNT = { max: 10, windowMs: 15 * 60 * 1000 }
export const LOGIN_FAILURES_PER_IP = { max: 50, windowMs: 15 * 60 * 1000 }
/**
 * Refused email-change requests per account (wrong password, address taken…), so a borrowed
 * session can neither guess the password nor look up which addresses have accounts.
 */
export const EMAIL_CHANGE_FAILURES = { max: 5, windowMs: 15 * 60 * 1000 }

/** A named limiter (shared by that name for the process), its options, and the key to count. */
export type Limit = readonly [name: string, options: { max: number, windowMs: number }, key: string]

/**
 * Counts an attempt against every limit, or fails with `RateLimited` (counting none) if
 * any is over. Succeeds with an Effect that takes the attempt back (safe to run twice).
 */
export const takeAttempt = Effect.fn('auth.takeAttempt')(function* (limits: ReadonlyArray<Limit>, message: string) {
  const registry = yield* RateLimiters
  const taken: Array<[ReturnType<typeof registry.get>, string]> = []
  const release = Effect.sync(() => taken.splice(0).forEach(([limiter, key]) => limiter.release(key)))
  for (const [name, options, key] of limits) {
    const limiter = registry.get(name, options)
    const result = limiter.consume(key)
    if (!result.ok) {
      yield* release
      return yield* RateLimited.fromMs(message, result.retryAfterMs)
    }
    taken.push([limiter, key])
  }
  return release
})
