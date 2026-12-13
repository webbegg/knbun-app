import { Clock, Effect, Layer } from 'effect'
import { runUseCase } from '#layers/core/server/use-case-testing'
import { clockAt } from '#layers/core/server/clock'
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

export { clockAt }

const unused = () => Promise.reject(new Error('not provided by this test'))

/**
 * Runs an auth use-case over `deps` (read at each call, so a test may swap the mailer).
 * Failures reject as the tagged error (with `code`).
 */
export function runAuth<A, E>(deps: AuthTestDeps, effect: Effect.Effect<A, E, Layer.Success<ReturnType<typeof authTestLayer>>>): Promise<A> {
  return runUseCase(Effect.provide(effect, authTestLayer(deps)).pipe(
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
