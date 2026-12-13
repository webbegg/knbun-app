import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { Effect, Queue } from 'effect'
import { callApi, makeTestApp, testAppDeps } from './testing'
import { Events } from './realtime/service'
import { workspaceTopic } from '#layers/core/shared/realtime'
import { users } from '#layers/auth/server/db/schema'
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
    db: Db.layerReady(database),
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

describe('the app\'s own event bus', () => {
  it('is one bus for the HttpApi and for Effect code run on the runtime', async () => {
    const ana = { id: 'ana', email: 'ana@example.com', name: 'Ana' }
    const db = await createTestDb()
    await db.insert(users).values({ ...ana, passwordHash: 'x' })
    const own = makeApp({ ...testAppDeps(db), bus: undefined })
    try {
      const created = await (await callApi(own, 'POST', '/api/workspaces', { as: ana, body: { name: 'Acme' } })).json()
      const heard = await own.runtime.runPromise(Effect.scoped(Effect.gen(function* () {
        const events = yield* Events
        const queue = yield* events.listen([workspaceTopic(created.workspace.id)])
        yield* Effect.promise(() => callApi(own, 'POST', '/api/workspaces/acme/labels', { as: ana, body: { name: 'Bug', color: '#eb5757' } }))
        return yield* Queue.take(queue)
      })))
      expect(heard).toMatchObject({ scope: 'workspace' })
    } finally {
      await own.dispose()
    }
  })
})

describe('background jobs', () => {
  const ana = { id: 'ana', email: 'ana@example.com', name: 'Ana' }

  it('empties old trash as soon as they start', async () => {
    const db = await createTestDb()
    await db.insert(users).values({ ...ana, passwordHash: 'x' })
    const jobsApp = makeTestApp(db)
    vi.spyOn(console, 'info').mockImplementation(() => {})
    await callApi(jobsApp, 'POST', '/api/workspaces', { as: ana, body: { name: 'Acme Rocket' } })
    await callApi(jobsApp, 'POST', '/api/workspaces/acme-rocket/teams/AR/issues', { as: ana, body: { title: 'Old' } })
    await callApi(jobsApp, 'DELETE', '/api/workspaces/acme-rocket/issues/AR-1', { as: ana })
    await db.run(`UPDATE issues SET deleted_at = 0`)
    const trash = async () => (await (await callApi(jobsApp, 'GET', '/api/workspaces/acme-rocket/trash', { as: ana })).json()).length
    expect(await trash()).toBe(1)

    jobsApp.startJobs()
    await vi.waitFor(async () => expect(await trash()).toBe(0))
    await jobsApp.dispose()
    vi.restoreAllMocks()
  })

  it('start once, and stop when the app is disposed', async () => {
    const jobsApp = makeTestApp(await createTestDb())
    const log: string[] = []
    const job = (name: string) => Effect.sync(() => log.push(`${name} started`)).pipe(
      Effect.andThen(Effect.never),
      Effect.onInterrupt(() => Effect.sync(() => log.push(`${name} stopped`)))
    )
    jobsApp.startJobs([job('first')])
    jobsApp.startJobs([job('second')])
    await vi.waitFor(() => expect(log).toEqual(['first started']))

    await jobsApp.dispose()
    expect(log).toEqual(['first started', 'first stopped'])
  })
})
