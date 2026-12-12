import type { Db as Database } from './db/client'
import { createEventBus } from './realtime/bus'
import { createRateLimiter } from './http/rate-limit'
import { createTestEvent, handleForTest } from './http/testing'
import { makeApp } from './app'
import type { App, AppDeps } from './app'
import type { User } from '#layers/auth/shared/session'
import { sessionSettings } from '#layers/auth/server/session/config'
import { writeSession } from '#layers/auth/server/session/session'

/** The session settings test apps use. */
export const TEST_SESSION = sessionSettings({ password: 'a-test-password-that-is-long-enough!', secure: true })

/** The whole app over `database` (e.g. `createTestDb()`), with harmless test doubles for the rest. */
export function makeTestApp(database: Database, overrides: Partial<AppDeps> = {}): App {
  return makeApp({
    db: { open: () => database, ready: async () => {} },
    mailer: { send: async () => {} },
    bus: createEventBus(),
    rateLimiter: (_, options) => createRateLimiter(options),
    trustProxy: false,
    session: TEST_SESSION,
    ...overrides
  })
}

/** A `knbun-session=…` cookie signing `user` in, as a sign-in would write it. */
export async function sessionCookie(user: User, settings = TEST_SESSION): Promise<string> {
  const event = createTestEvent(new Request('http://localhost/api/auth/login', { method: 'POST' }))
  await writeSession(event, settings, { user })
  const cookies = [event.node.res.getHeader('set-cookie')].flat().map(String)
  return cookies.findLast(c => c.startsWith('knbun-session=') && !c.startsWith('knbun-session=;'))!.split(';')[0]!
}

/** Calls the app's API like a browser: `body` goes out as JSON, `as` signs that user in. */
export async function callApi(app: App, method: string, path: string, { body, as, headers = {} }: { body?: unknown, as?: User, headers?: Record<string, string> } = {}): Promise<Response> {
  const cookie = as ? await sessionCookie(as) : undefined
  return handleForTest(app.handle, new Request(`http://localhost${path}`, {
    method,
    headers: {
      ...body === undefined ? {} : { 'content-type': 'application/json' },
      ...cookie ? { cookie } : {},
      ...headers
    },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body)
  }))
}
