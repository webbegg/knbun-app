import { randomUUID } from 'node:crypto'
import { Context, Effect, Layer } from 'effect'
import { clearSession as clearH3Session, getSession, updateSession } from 'h3'
import type { H3Event, SessionConfig as H3SessionConfig } from 'h3'
import type { SessionData, User } from '#layers/auth/shared/session'
import { SessionConfig } from './config'
import type { SessionSettings } from './config'

export const SESSION_COOKIE = 'knbun-session'

const h3Config = (settings: SessionSettings): H3SessionConfig => ({
  name: SESSION_COOKIE,
  password: settings.password,
  // Cookie only: never read a sealed session from an `x-knbun-session-session` header.
  sessionHeader: false,
  // No maxAge: a browser-session cookie, as before.
  cookie: { httpOnly: true, secure: settings.secure, sameSite: 'lax', path: '/' }
})

/** The session in the request's cookie: `{ user }` when signed in, `{}` otherwise. */
export async function readSession(event: H3Event, settings: SessionSettings): Promise<SessionData> {
  const { data } = await getSession<SessionData>(event, h3Config(settings))
  return data.user ? { user: data.user } : {}
}

/** Replaces, never merges, any previous session: a fresh id holding only `{ user }`. */
export async function writeSession(event: H3Event, settings: SessionSettings, data: { user: User }): Promise<void> {
  const config = h3Config(settings)
  await clearH3Session(event, config)
  // Start from an empty session, not the one in the request's cookie (which h3 would re-read).
  event.context.sessions = { ...event.context.sessions, [SESSION_COOKIE]: { id: randomUUID(), createdAt: Date.now(), data: {} } }
  await updateSession<SessionData>(event, config, { user: data.user })
}

/** Signs out. Safe without a session. */
export async function clearSession(event: H3Event, settings: SessionSettings): Promise<void> {
  await clearH3Session(event, h3Config(settings))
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
