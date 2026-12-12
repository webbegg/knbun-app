import { createServer, request as httpRequest } from 'node:http'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Effect, Fiber, Stream } from 'effect'
import { TestClock } from 'effect/testing'
import { createApp, eventHandler, toNodeListener } from 'h3'
import { createTestDb } from '#layers/core/server/db/testing'
import type { Db as Database } from '#layers/core/server/db/client'
import { createEventBus } from '#layers/core/server/realtime/bus'
import type { EventBus } from '#layers/core/server/realtime/bus'
import { Events } from '#layers/core/server/realtime/service'
import { topicEvents } from '#layers/core/server/realtime/sse'
import { serveApi } from '#layers/core/server/http/bridge'
import { CLIENT_ID_HEADER, membershipTopic } from '#layers/core/shared/realtime'
import { callApi, makeTestApp, sessionCookie } from '#layers/core/server/testing'
import type { App } from '#layers/core/server/app'
import type { User } from '#layers/auth/shared/session'
import { users } from '#layers/auth/server/db/schema'

// GET /api/workspaces/:slug/events: the live-update stream, as the old route served it.

const ana: User = { id: 'ana', email: 'ana@example.com', name: 'Ana' }
const bob: User = { id: 'bob', email: 'bob@example.com', name: 'Bob' }

let db: Database
let app: App
let bus: EventBus<Record<string, unknown>>
let workspaceId: string
/** Live bus subscriptions (topicCount counts topics, and two streams share theirs). */
let listening = 0

/** A bus that counts its live subscriptions. */
function countingBus(): EventBus<Record<string, unknown>> {
  const inner = createEventBus<Record<string, unknown>>()
  return {
    ...inner,
    subscribe: (topics, listener) => {
      listening++
      const unsubscribe = inner.subscribe(topics, listener)
      let done = false
      return () => {
        if (!done) {
          done = true
          listening--
          unsubscribe()
        }
      }
    }
  }
}

beforeEach(async () => {
  db = await createTestDb()
  await db.insert(users).values([
    { id: ana.id, email: ana.email, name: ana.name, passwordHash: 'x' },
    { id: bob.id, email: bob.email, name: bob.name, passwordHash: 'x' }
  ])
  listening = 0
  bus = countingBus()
  app = makeTestApp(db, { bus })
  workspaceId = (await (await callApi(app, 'POST', '/api/workspaces', { as: ana, body: { name: 'Acme Rocket' } })).json()).workspace.id
})
afterEach(() => app.dispose())

/** Opens the stream; resolves once it listens on the bus (as the old route did before answering). */
async function open(client?: string) {
  const before = listening
  const response = await callApi(app, 'GET', `/api/workspaces/acme-rocket/events${client ? `?client=${client}` : ''}`, { as: ana })
  const reader = response.body!.getReader()
  const decoder = new TextDecoder()
  // The subscriptions (changes, and the revoke signal) start when the body is first pulled.
  const first = reader.read()
  await vi.waitFor(() => expect(listening).toBe(before + 2))
  let pending: Promise<ReadableStreamReadResult<Uint8Array>> | undefined = first
  return {
    response,
    /** The next chunk as text, or null once the stream has ended. */
    next: async () => {
      const result = await (pending ?? reader.read())
      pending = undefined
      return result.done ? null : decoder.decode(result.value)
    },
    cancel: () => reader.cancel()
  }
}

const issueWrite = (title: string, client?: string) => callApi(app, 'POST', '/api/workspaces/acme-rocket/teams/AR/issues', {
  as: ana,
  body: { title },
  headers: client ? { [CLIENT_ID_HEADER]: client } : {}
})

describe('the live-update stream', () => {
  it('answers with an event stream and h3\'s headers', async () => {
    const stream = await open()
    expect(stream.response.status).toBe(200)
    expect(stream.response.headers.get('content-type')).toBe('text/event-stream')
    expect(stream.response.headers.get('cache-control')).toBe('private, no-cache, no-store, no-transform, must-revalidate, max-age=0')
    expect(stream.response.headers.get('x-accel-buffering')).toBe('no')
    await stream.cancel()
  })

  it('does not send a tab its own changes, sends them to other tabs, and never leaks the tab id', async () => {
    const mine = await open('tab-AAAAAAAA')
    const other = await open('tab-BBBBBBBB')

    await issueWrite('By A', 'tab-AAAAAAAA')
    expect(await other.next()).toBe('data: {"scope":"issue","teamKey":"AR","identifier":"AR-1"}\n\n')

    await issueWrite('By someone without a tab id')
    // A's first message is the second change: its own was skipped.
    expect(await mine.next()).toBe('data: {"scope":"issue","teamKey":"AR","identifier":"AR-2"}\n\n')
    await mine.cancel()
    await other.cancel()
  })

  it('also carries what the workspace shares', async () => {
    const stream = await open()
    bus.publish(`workspace:${workspaceId}`, { scope: 'workspace', issues: true, origin: null })
    expect(await stream.next()).toBe('data: {"scope":"workspace","issues":true}\n\n')
    await stream.cancel()
  })

  it('closes when the member loses access, and lets go of the bus', async () => {
    const stream = await open()
    bus.publish(membershipTopic(workspaceId, ana.id), {})
    expect(await stream.next()).toBeNull()
    await vi.waitFor(() => expect(listening).toBe(0))
  })

  it('answers a non-member with 404 and an anonymous caller with 401', async () => {
    const stranger = await callApi(app, 'GET', '/api/workspaces/acme-rocket/events', { as: bob })
    expect(stranger.status).toBe(404)
    expect(await stranger.json()).toMatchObject({ statusMessage: 'Workspace not found', data: { code: 'not_found' } })
    expect((await callApi(app, 'GET', '/api/workspaces/acme-rocket/events')).status).toBe(401)
  })
})

describe('topicEvents heartbeat', () => {
  it('sends a ping every 25 seconds, not before', async () => {
    const pings = await Effect.runPromise(Effect.gen(function* () {
      const events = yield* Events
      const received: string[] = []
      const fiber = yield* topicEvents(events, { topics: ['team:t'], revokedTopic: 'membership:w:u' }, message => message).pipe(
        Stream.runForEach(chunk => Effect.sync(() => received.push(chunk))),
        Effect.forkChild
      )
      yield* TestClock.adjust('24 seconds')
      const early = received.length
      yield* TestClock.adjust('1 second')
      const atFirst = received.length
      yield* TestClock.adjust('50 seconds')
      yield* Fiber.interrupt(fiber)
      return { early, atFirst, received }
    }).pipe(Effect.provide(Events.layerFrom(createEventBus())), Effect.provide(TestClock.layer())))

    expect(pings.early).toBe(0)
    expect(pings.atFirst).toBe(1)
    expect(pings.received).toEqual(Array.from({ length: 3 }, () => 'event: ping\ndata: \n\n'))
  })
})

describe('a client that disconnects (real HTTP server)', () => {
  let server: Server
  let port: number
  beforeEach(async () => {
    const h3 = createApp()
    h3.use(eventHandler(event => serveApi(event, app.handle)))
    server = createServer(toNodeListener(h3))
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    port = (server.address() as AddressInfo).port
  })
  afterEach(() => new Promise(resolve => server.close(resolve)))

  it('releases its bus subscriptions', async () => {
    const cookie = await sessionCookie(ana)
    const received = new Promise<void>((resolve, reject) => {
      const req = httpRequest({ port, host: '127.0.0.1', path: '/api/workspaces/acme-rocket/events', headers: { cookie } }, (res) => {
        res.once('data', () => {
          // Got an event: now go away, as a closed tab does.
          req.destroy()
          resolve()
        })
      })
      req.on('error', (error: NodeJS.ErrnoException) => {
        if (error.code !== 'ECONNRESET') reject(error)
      })
      req.end()
    })
    // Something to receive, once the stream listens.
    await vi.waitFor(() => expect(listening).toBe(2))
    bus.publish(`workspace:${workspaceId}`, { scope: 'workspace', issues: false, origin: null })
    await received
    await vi.waitFor(() => expect(listening).toBe(0), { timeout: 2000 })
  })
})
