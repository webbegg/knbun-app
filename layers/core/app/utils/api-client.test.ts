import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createTestDb } from '#layers/core/server/db/testing'
import type { Db as Database } from '#layers/core/server/db/client'
import { createEventBus } from '#layers/core/server/realtime/bus'
import { handleForTest } from '#layers/core/server/http/testing'
import { makeTestApp, sessionCookie } from '#layers/core/server/testing'
import type { App } from '#layers/core/server/app'
import { CLIENT_ID_HEADER, workspaceTopic } from '#layers/core/shared/realtime'
import type { User } from '#layers/auth/shared/session'
import { users } from '#layers/auth/server/db/schema'
import { workspaceMembers } from '#layers/workspace/server/db/schema'
import { ApiError, makeApiClient, useApiClient } from './api-client'
import { tabClientId } from './client-id'

/** A client whose every request is answered by `answer` (no server). */
const clientAnswering = (answer: (request: Request) => Response | Promise<Response>) =>
  makeApiClient({ clientId: 'tab-1234abcd', baseUrl: 'http://localhost', fetch: async (input, init) => answer(new Request(input, init)) })

const ana: User = { id: 'ana', email: 'ana@example.com', name: 'Ana' }
const mia: User = { id: 'mia', email: 'mia@example.com', name: 'Mia' }

let app: App
let db: Database
let workspaceId: string
/** Every request the client sent, as the server received it. */
let sent: Request[]
/** What reached the workspace topic. */
let announced: { origin?: string | null }[]

/** The SPA's client, signed in as `user`, talking to the real API handler. */
async function clientFor(user: User, clientId = 'tab-1') {
  const cookie = await sessionCookie(user)
  return makeApiClient({
    clientId,
    baseUrl: 'http://localhost',
    fetch: async (input, init) => {
      const request = new Request(input, init)
      request.headers.set('cookie', cookie)
      sent.push(request.clone())
      return handleForTest(app.handle, request)
    }
  })
}

/** Runs `call` and returns what it rejected with. */
async function rejection(call: Promise<unknown>): Promise<ApiError> {
  try {
    await call
  } catch (error) {
    return error as ApiError
  }
  throw new Error('expected the call to fail')
}

beforeEach(async () => {
  db = await createTestDb()
  await db.insert(users).values([ana, mia].map(user => ({ ...user, passwordHash: 'x', emailVerifiedAt: new Date() })))
  const bus = createEventBus<Record<string, unknown>>()
  app = makeTestApp(db, { bus })
  sent = []
  const created = await (await clientFor(ana)).workspaces.create({ payload: { name: 'Acme' } })
  workspaceId = created.workspace.id
  await db.insert(workspaceMembers).values({ workspaceId, userId: mia.id, role: 'member' })
  announced = []
  sent = []
  bus.subscribe([workspaceTopic(workspaceId)], message => announced.push(message as { origin?: string | null }))
})
afterEach(() => app.dispose())

describe('makeApiClient', () => {
  it('sends this tab\'s client id on every request, so live updates skip the tab that wrote', async () => {
    const api = await clientFor(ana, 'tab-1234abcd')
    await api.labels.create({ params: { slug: 'acme' }, payload: { name: 'Bug', color: '#eb5757' } })
    await api.labels.list({ params: { slug: 'acme' } })
    expect(sent.length).toBeGreaterThan(0)
    expect(sent.every(request => request.headers.get(CLIENT_ID_HEADER) === 'tab-1234abcd')).toBe(true)
    expect(announced.at(-1)?.origin).toBe('tab-1234abcd')
  })

  it('returns the decoded body, and nothing for a 204', async () => {
    const api = await clientFor(ana)
    const label = await api.labels.create({ params: { slug: 'acme' }, payload: { name: 'Bug', color: '#eb5757' } })
    expect(label).toMatchObject({ name: 'Bug', color: '#eb5757' })
    expect(await api.labels.list({ params: { slug: 'acme' } })).toEqual([label])
    expect(await api.labels.delete({ params: { slug: 'acme', labelId: label.id } })).toBeUndefined()
  })

  it('rejects a 404 in $fetch\'s shape', async () => {
    const api = await clientFor(ana)
    const error = await rejection(api.labels.list({ params: { slug: 'nowhere' } }))
    expect(error).toBeInstanceOf(ApiError)
    expect(error.statusCode).toBe(404)
    expect(error.data).toMatchObject({ statusCode: 404, statusMessage: expect.any(String), data: { code: 'not_found' } })
    expect(error.statusMessage).toBe(error.data?.statusMessage)
  })

  it('rejects a 403 in $fetch\'s shape', async () => {
    const api = await clientFor(mia)
    const error = await rejection(api.agents.list({ params: { slug: 'acme' } }))
    expect(error.statusCode).toBe(403)
    expect(error.data).toMatchObject({ statusMessage: 'Only workspace owners and admins can manage agents', data: { code: 'forbidden' } })
  })

  it('sends what the user typed and lets the server decode it (a lowercase team key)', async () => {
    const api = await clientFor(ana)
    const team = await api.teams.create({ params: { slug: 'acme' }, payload: { name: ' Design ', key: 'dsn' } })
    expect(team).toMatchObject({ name: 'Design', key: 'DSN' })
  })

  it('rejects what the server refuses with its 400 and issues', async () => {
    const api = await clientFor(ana)
    const error = await rejection(api.labels.create({ params: { slug: 'acme' }, payload: { name: 'Bug', color: 'red' } }))
    expect(error.statusCode).toBe(400)
    expect(error.data).toMatchObject({ statusMessage: 'Invalid request', data: { code: 'invalid', issues: [{ path: ['color'], message: 'Use a color like #eb5757' }] } })
  })

  it('is typed by the API definition (checked by typecheck, never run)', () => {
    const typed = async (api: Awaited<ReturnType<typeof clientFor>>) => {
      // @ts-expect-error a label needs a name
      await api.labels.create({ params: { slug: 'acme' }, payload: { color: '#eb5757' } })
      // @ts-expect-error and its workspace
      await api.labels.create({ payload: { name: 'Bug' } })
      // @ts-expect-error the list is labels, not a number
      const count: number = await api.labels.list({ params: { slug: 'acme' } })
      // Payloads are what the user typed: priority may be left out (the server defaults it).
      await api.issues.create({ params: { slug: 'acme', key: 'ENG' }, payload: { title: 'Hello' } })
      // @ts-expect-error unknown endpoint
      await api.labels.rename()
      return count
    }
    expect(typed).toBeTypeOf('function')
  })

  it('rejects a 401 when signed out, in $fetch\'s shape', async () => {
    const api = makeApiClient({ clientId: 'tab-1234abcd', baseUrl: 'http://localhost', fetch: async (input, init) => handleForTest(app.handle, new Request(input, init)) })
    const error = await rejection(api.labels.list({ params: { slug: 'acme' } }))
    expect(error.statusCode).toBe(401)
    expect(error.data).toMatchObject({ statusCode: 401, data: { code: 'unauthorized' } })
  })

  it('falls back to the status text for an error body that is not knbun\'s, never to the URL', async () => {
    const api = clientAnswering(() => new Response('<html>Bad gateway</html>', { status: 502, statusText: 'Bad Gateway', headers: { 'content-type': 'text/html' } }))
    const error = await rejection(api.members.acceptInvite({ params: { token: 'knbun_inv_secret' } }))
    expect(error).toBeInstanceOf(ApiError)
    expect(error.statusCode).toBe(502)
    expect(error.statusMessage).toBe('Bad Gateway')
    expect(error.data).toBeUndefined()
    expect(error.message).not.toContain('knbun_inv_secret')
  })

  it('returns a success body its schema does not describe, as $fetch did, and logs it', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const api = clientAnswering(() => Response.json({ not: 'labels', secret: 'knbun_tok_shown_once' }))
      expect(await api.labels.list({ params: { slug: 'acme' } })).toEqual({ not: 'labels', secret: 'knbun_tok_shown_once' })
      expect(warn).toHaveBeenCalledOnce()
      expect(JSON.stringify(warn.mock.calls)).not.toContain('knbun_tok_shown_once')
    } finally {
      warn.mockRestore()
    }
  })

  it('returns the text of a success that is not JSON, and nothing for an empty one, as $fetch did', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      expect(await clientAnswering(() => new Response('<html>portal</html>', { status: 200 })).labels.list({ params: { slug: 'acme' } })).toBe('<html>portal</html>')
      expect(await clientAnswering(() => new Response('', { status: 200 })).labels.list({ params: { slug: 'acme' } })).toBeUndefined()
    } finally {
      warn.mockRestore()
    }
  })

  it('keeps a gateway\'s JSON error body and falls back to the status text, or a generic message', async () => {
    const gateway = await rejection(clientAnswering(() => Response.json({ error: 'upstream' }, { status: 504, statusText: 'Gateway Timeout' })).labels.list({ params: { slug: 'acme' } }))
    expect(gateway).toMatchObject({ statusCode: 504, statusMessage: 'Gateway Timeout', data: { error: 'upstream' } })
    const bare = await rejection(clientAnswering(() => new Response(null, { status: 503 })).labels.list({ params: { slug: 'acme' } }))
    expect(bare).toMatchObject({ statusCode: 503, statusMessage: 'Request failed (503)', data: undefined })
  })

  it('answers a request it cannot encode with the 400 the server would have, sending nothing', async () => {
    const requests: Request[] = []
    const api = clientAnswering((request) => {
      requests.push(request)
      return Response.json({})
    })
    const error = await rejection(api.labels.create({ params: { slug: 'acme' }, payload: { name: 5, color: '#eb5757' } as never }))
    expect(error).toMatchObject({ statusCode: 400, data: { statusMessage: 'Invalid request', data: { code: 'invalid', issues: [{ path: ['name'] }] } } })
    expect(requests).toEqual([])
  })

  it('keeps fields the schema leaves out, as $fetch did', async () => {
    const api = clientAnswering(() => Response.json([{ id: 'l1', name: 'Bug', color: '#eb5757', issueCount: 0, extra: true }]))
    expect(await api.labels.list({ params: { slug: 'acme' } })).toEqual([{ id: 'l1', name: 'Bug', color: '#eb5757', issueCount: 0, extra: true }])
  })

  it('rejects with what failed when the network does, with no status or body', async () => {
    const api = clientAnswering(() => {
      throw new TypeError('Failed to fetch')
    })
    const error = await rejection(api.labels.list({ params: { slug: 'acme' } })) as unknown as { statusCode?: number, data?: unknown }
    expect(error).not.toBeInstanceOf(ApiError)
    expect(error.statusCode).toBeUndefined()
    expect(error.data).toBeUndefined()
  })

  it('sends no trace headers, as $fetch did', async () => {
    const api = await clientFor(ana)
    await api.labels.list({ params: { slug: 'acme' } })
    expect([...sent.at(-1)!.headers.keys()].filter(name => name === 'traceparent' || name === 'b3')).toEqual([])
  })

  it('leaves undefined fields out of the body, as JSON does', async () => {
    const api = await clientFor(ana)
    const team = await api.teams.create({ params: { slug: 'acme' }, payload: { name: 'Ops', key: 'OPS' } })
    const issue = await api.issues.create({ params: { slug: 'acme', key: team.key }, payload: { title: 'Hello', description: undefined as unknown as string } })
    expect(issue).toMatchObject({ title: 'Hello' })
    expect(await sent.at(-1)!.json()).toEqual({ title: 'Hello' })
  })
})

describe('useApiClient', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('calls the page\'s own origin with this tab\'s client id, through one shared client', async () => {
    const requests: Request[] = []
    vi.stubGlobal('location', { origin: 'https://knbun.example' })
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push(new Request(input, init))
      return Response.json({})
    })
    expect(useApiClient()).toBe(useApiClient())
    await useApiClient().session.get()
    expect(requests.map(request => request.url)).toEqual(['https://knbun.example/api/auth/session'])
    expect(requests[0]!.headers.get(CLIENT_ID_HEADER)).toBe(tabClientId)
  })
})
