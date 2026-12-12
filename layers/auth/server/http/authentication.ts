import { Effect, Layer } from 'effect'
import { Unauthorized } from '#layers/core/shared/errors'
import { CurrentEvent } from '#layers/core/shared/http'
import { domainErrorResponse } from '#layers/core/server/http/errors'
import { Authentication, CurrentUser } from '#layers/auth/shared/session'
import { SessionStore } from '#layers/auth/server/session/session'

/** Cookie sessions only: an `Authorization` header is ignored, so a token never stands in for a session. */
export const AuthenticationLive = Layer.effect(Authentication, Effect.gen(function* () {
  const store = yield* SessionStore
  return httpEffect => Effect.gen(function* () {
    const { user } = yield* store.read(yield* CurrentEvent)
    if (!user) {
      return yield* domainErrorResponse(new Unauthorized({ message: 'Unauthorized' }))
    }
    return yield* Effect.provideService(httpEffect, CurrentUser, user)
  })
}))
