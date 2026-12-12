import { Context, Effect, Layer } from 'effect'
import { useSession } from 'h3'
import type { H3Event } from 'h3'
import type { SessionData, User } from '#layers/auth/shared/session'
import { SessionConfig } from './config'
import type { SessionSettings } from './config'

export const SESSION_COOKIE = 'knbun-session'

const open = (event: H3Event, settings: SessionSettings) => useSession<SessionData>(event, {
  name: SESSION_COOKIE,
  password: settings.password,
  // No maxAge: a browser-session cookie, as before.
  cookie: { httpOnly: true, secure: settings.secure, sameSite: 'lax', path: '/' }
})

/** The session in the request's cookie: `{ user }` when signed in, `{}` otherwise. */
export async function readSession(event: H3Event, settings: SessionSettings): Promise<SessionData> {
  const { data } = await open(event, settings)
  return data.user ? { user: data.user } : {}
}

/** Replaces, never merges, any previous session (a fresh id), then stores `{ user }`. */
export async function writeSession(event: H3Event, settings: SessionSettings, data: { user: User }): Promise<void> {
  const session = await open(event, settings)
  await session.clear()
  await session.update({ user: data.user })
}

/** Signs out. Safe without a session. */
export async function clearSession(event: H3Event, settings: SessionSettings): Promise<void> {
  const session = await open(event, settings)
  await session.clear()
}

/** The session cookie of the request being served. Old Nitro routes use the functions above with the same settings. */
export class SessionStore extends Context.Service<SessionStore, {
  readonly read: (event: H3Event) => Effect.Effect<SessionData>
  readonly write: (event: H3Event, data: { user: User }) => Effect.Effect<void>
  readonly clear: (event: H3Event) => Effect.Effect<void>
}>()('knbun/auth/SessionStore') {
  static readonly layer = Layer.effect(SessionStore, Effect.gen(function* () {
    const settings = yield* SessionConfig
    return SessionStore.of({
      read: event => Effect.promise(() => readSession(event, settings)),
      write: (event, data) => Effect.promise(() => writeSession(event, settings, data)),
      clear: event => Effect.promise(() => clearSession(event, settings))
    })
  }))
}
