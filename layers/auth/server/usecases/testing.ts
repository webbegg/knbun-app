import { Clock, Effect, Layer } from 'effect'
import { runFacade } from '#layers/core/server/facade'
import type { Mailer } from '#layers/core/server/mail/mailer'
import { Mail } from '#layers/core/server/mail/service'
import type { EmailVerificationRepository, UserRepository } from '../domain/ports'
import { authPortsLayer } from '../infrastructure/auth-layers'
import { PasswordHasher } from '../session/hasher'

/** What the auth use-case tests run against: repositories over a test database, and doubles. */
export interface AuthTestDeps {
  users: UserRepository
  verifications?: EmailVerificationRepository
  mailer?: Mailer
  hasher?: { hash?: (plain: string) => Promise<string>, verify: (hash: string, plain: string) => Promise<boolean> }
  appUrl?: string
  now?: () => number
}

/** A clock reading `now()` each time, so a test can move time between calls. */
export function clockAt(now: () => number): Clock.Clock {
  const nanos = () => BigInt(now()) * 1_000_000n
  return {
    currentTimeMillisUnsafe: now,
    currentTimeMillis: Effect.sync(now),
    currentTimeNanosUnsafe: nanos,
    currentTimeNanos: Effect.sync(nanos),
    monotonicTimeNanosUnsafe: nanos,
    monotonicTimeNanos: Effect.sync(nanos),
    sleep: () => Effect.void
  }
}

const unused = () => Promise.reject(new Error('not provided by this test'))

/**
 * Runs an auth use-case over `deps` (read at each call, so a test may swap the mailer).
 * Failures reject as `DomainError` (with `code`), as the use-cases threw before Effect.
 */
export function runAuth<A, E>(deps: AuthTestDeps, effect: Effect.Effect<A, E, Layer.Success<ReturnType<typeof authTestLayer>>>): Promise<A> {
  return runFacade(Effect.provide(effect, authTestLayer(deps)).pipe(
    Effect.provideService(Clock.Clock, clockAt(deps.now ?? Date.now))
  ))
}

function authTestLayer(deps: AuthTestDeps) {
  return Layer.mergeAll(
    authPortsLayer({
      users: deps.users,
      verifications: deps.verifications ?? new Proxy({} as EmailVerificationRepository, { get: () => unused })
    }),
    Mail.layerFrom(deps.mailer ?? { send: async () => {} }),
    Layer.succeed(PasswordHasher, PasswordHasher.of({
      hash: plain => Effect.promise(() => (deps.hasher?.hash ?? unused)(plain)),
      verify: (hash, plain) => Effect.promise(() => (deps.hasher?.verify ?? unused)(hash, plain))
    }))
  )
}
