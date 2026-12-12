import { Effect } from 'effect'
import { HttpApiBuilder } from 'effect/http-api'
import { CurrentEvent } from '#layers/core/shared/http'
import { Api } from '#layers/core/shared/api'
import { SessionStore } from '#layers/auth/server/session/session'

export const SessionHandlers = HttpApiBuilder.group(Api, 'session', Effect.fn(function* (handlers) {
  const store = yield* SessionStore
  return handlers
    .handle('get', () => Effect.gen(function* () {
      return yield* store.read(yield* CurrentEvent)
    }))
    .handle('clear', () => Effect.gen(function* () {
      yield* store.clear(yield* CurrentEvent)
    }))
}))
