import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Effect } from 'effect'
import { createTestDb } from './db/testing'
import type { Db as Database } from './db/client'
import { createEventBus } from './realtime/bus'
import { createRateLimiter } from './http/rate-limit'
import { handleForTest } from './http/testing'
import { Db } from './db/service'
import { makeApp } from './app'
import type { App } from './app'

let app: App
let database: Database

beforeAll(async () => {
  database = await createTestDb()
  app = makeApp({
    db: { open: () => database, ready: async () => {} },
    mailer: { send: async () => {} },
    bus: createEventBus(),
    rateLimiter: (_, options) => createRateLimiter(options),
    trustProxy: false,
    appUrl: () => 'https://knbun.test',
    session: { password: 'a-test-password-that-is-long-enough!', secure: true }
  })
})
afterAll(() => app.dispose())

describe('the composed app', () => {
  it('serves the HttpApi with every service provided', async () => {
    const response = await handleForTest(app.handle, new Request('http://localhost/api/auth/session'))
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({})
  })

  it('runs Effect code for Nitro-side callers', async () => {
    const client = await app.runtime.runPromise(Effect.flatMap(Effect.service(Db), db => db.client))
    expect(client).toBe(database)
  })
})
