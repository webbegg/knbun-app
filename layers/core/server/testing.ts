import type { Db as Database } from './db/client'
import { Db } from './db/service'
import { createEventBus } from './realtime/bus'
import { createRateLimiter } from './http/rate-limit'
import type { RateLimiter } from './http/rate-limit'
import { createTestEvent, handleForTest } from './http/testing'
import { makeApp } from './app'
import type { App, AppDeps } from './app'
import type { User } from '#layers/auth/shared/session'
import { sessionSettings } from '#layers/auth/server/session/config'
import { writeSession } from '#layers/auth/server/session/session'

/** The session settings test apps use. */
export const TEST_SESSION = sessionSettings({ password: 'a-test-password-that-is-long-enough!', secure: true })

/** The origin test apps put in email links. */
export const TEST_APP_URL = 'https://knbun.test'

/** One limiter per name for the app's life, as `useRateLimiter` keeps them in Nitro. */
function rateLimiterRegistry(): AppDeps['rateLimiter'] {
  const limiters = new Map<string, RateLimiter>()
  return (name, options) => {
    let limiter = limiters.get(name)
    if (!limiter) {
      limiter = createRateLimiter(options)
      limiters.set(name, limiter)
    }
    return limiter
  }
}

/** The whole app over `database` (e.g. `createTestDb()`), with harmless test doubles for the rest. */
export function makeTestApp(database: Database, overrides: Partial<AppDeps> = {}): App {
  return makeApp(testAppDeps(database, overrides))
}

/** What `makeTestApp` builds the app from, for tests that build a part of it (e.g. `makeAppLayer`). */
export function testAppDeps(database: Database, overrides: Partial<AppDeps> = {}): AppDeps {
  return {
    db: Db.layerReady(database),
    mailer: { send: async () => {} },
    bus: createEventBus(),
    rateLimiter: rateLimiterRegistry(),
    trustProxy: false,
    appUrl: () => TEST_APP_URL,
    session: TEST_SESSION,
    ...overrides
  }
}

/** A `knbun-session=…` cookie signing `user` in, as a sign-in would write it. */
export async function sessionCookie(user: User, settings = TEST_SESSION): Promise<string> {
  const event = createTestEvent(new Request('http://localhost/api/auth/login', { method: 'POST' }))
  await writeSession(event, settings, { user })
  const cookies = [event.node.res.getHeader('set-cookie')].flat().map(String)
  return cookies.findLast(c => c.startsWith('knbun-session=') && !c.startsWith('knbun-session=;'))!.split(';')[0]!
}

/** The `knbun-session=…` pair a response set (for the next request), or undefined. */
export function setSessionCookie(response: Response): string | undefined {
  return response.headers.getSetCookie().findLast(c => c.startsWith('knbun-session=') && !c.startsWith('knbun-session=;'))?.split(';')[0]
}

/**
 * Calls the app's API like a browser: `body` goes out as JSON (a string as is), `as` signs
 * that user in (or `cookie` sends one), `remoteAddress` is the client's address.
 */
export async function callApi(app: App, method: string, path: string, { body, as, cookie: given, headers = {}, remoteAddress }: {
  body?: unknown
  as?: User
  cookie?: string
  headers?: Record<string, string>
  remoteAddress?: string
} = {}): Promise<Response> {
  const cookie = as ? await sessionCookie(as) : given
  return handleForTest(app.handle, new Request(`http://localhost${path}`, {
    method,
    headers: {
      ...body === undefined ? {} : { 'content-type': 'application/json' },
      ...cookie ? { cookie } : {},
      ...headers
    },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body)
  }), { remoteAddress })
}
