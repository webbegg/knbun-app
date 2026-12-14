import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Effect } from 'effect'
import { eq } from 'drizzle-orm'
import { createTestDb } from '#layers/core/server/db/testing'
import type { Db as Database } from '#layers/core/server/db/client'
import { createEventBus } from '#layers/core/server/realtime/bus'
import { CLIENT_ID_HEADER, workspaceTopic } from '#layers/core/shared/realtime'
import { callApi, makeTestApp } from '#layers/core/server/testing'
import type { App } from '#layers/core/server/app'
import type { User } from '#layers/auth/shared/session'
import { users } from '#layers/auth/server/db/schema'
import { workspaceMembers } from '#layers/workspace/server/db/schema'
import { ideaCaptures, ideas, ideaReferences } from '../db/schema'
import { IdeaWork } from '../infrastructure/idea-work'

const ana: User = { id: 'ana', email: 'ana@example.com', name: 'Ana' }
const mia: User = { id: 'mia', email: 'mia@example.com', name: 'Mia' }
const bob: User = { id: 'bob', email: 'bob@example.com', name: 'Bob' }
const cat: User = { id: 'cat', email: 'cat@example.com', name: 'Cat' }
const eve: User = { id: 'eve', email: 'eve@example.com', name: 'Eve' }

let app: App
let db: Database
let workspaceId: string
/** What reached the workspace topic. */
let announced: Record<string, unknown>[]

beforeEach(async () => {
  db = await createTestDb()
  await db.insert(users).values([ana, mia, bob, cat, eve].map(user => ({ ...user, passwordHash: 'x', emailVerifiedAt: new Date() })))
  const bus = createEventBus<Record<string, unknown>>()
  app = makeTestApp(db, { bus })
  workspaceId = (await (await callApi(app, 'POST', '/api/workspaces', { as: ana, body: { name: 'Acme' } })).json()).workspace.id
  await callApi(app, 'POST', '/api/workspaces', { as: eve, body: { name: 'Evil' } })
  await db.insert(workspaceMembers).values([
    { workspaceId, userId: mia.id, role: 'member' },
    { workspaceId, userId: bob.id, role: 'member' },
    { workspaceId, userId: cat.id, role: 'admin' }
  ])
  announced = []
  bus.subscribe([workspaceTopic(workspaceId)], message => announced.push(message))
})
afterEach(() => app.dispose())

const base = '/api/workspaces/acme/ideas'
const tab = { [CLIENT_ID_HEADER]: 'tab-1234abcd' }

/** Waits for the evaluation start a capture forks in the background (it finds no agent set up here). */
const settled = () => app.runtime.runPromise(Effect.flatMap(Effect.service(IdeaWork), work => work.settled()))

async function capture(body: Record<string, unknown> = {}, as = mia) {
  const response = await callApi(app, 'POST', base, { as, body: { note: 'Try htmx for the board', clientKey: crypto.randomUUID(), ...body } })
  const idea = await response.json()
  await settled()
  return { status: response.status, idea }
}

describe('capture (S2)', () => {
  it('lets a member capture: 201 with the idea, references lifted from the note, announced with the tab', async () => {
    const clientKey = crypto.randomUUID()
    const response = await callApi(app, 'POST', base, {
      as: mia,
      headers: tab,
      body: {
        note: 'Board with htmx\nSee https://youtu.be/abc?t=75 and https://example.com/post.',
        references: [{ url: 'https://github.com/bigskysoftware/htmx', title: 'htmx' }],
        clientKey
      }
    })

    expect(response.status).toBe(201)
    const idea = await response.json()
    expect(idea).toMatchObject({
      id: expect.any(String),
      title: 'Board with htmx',
      note: 'Board with htmx\nSee https://youtu.be/abc?t=75 and https://example.com/post.',
      state: 'new',
      evaluationNote: null,
      answer: null,
      round: 0,
      createdBy: { id: 'mia', name: 'Mia' },
      proposals: [],
      evaluation: null,
      researchDoc: null
    })
    expect(idea.references.map((r: Record<string, unknown>) => [r.url, r.kind, r.title, r.timestampSeconds])).toEqual([
      ['https://github.com/bigskysoftware/htmx', 'repo', 'htmx', null],
      ['https://youtu.be/abc?t=75', 'video', null, 75],
      ['https://example.com/post', 'article', null, null]
    ])
    await settled()
    // The capture's own change carries the tab; the background start's (no agent set up) has none.
    expect(announced[0]).toEqual({ scope: 'ideas', ideaId: idea.id, origin: 'tab-1234abcd' })
  })

  it('returns the stored idea with 200 for a repeated clientKey, creating nothing', async () => {
    const clientKey = crypto.randomUUID()
    const first = await capture({ clientKey })
    announced = []
    const again = await capture({ clientKey, note: 'Something else' })

    expect(first.status).toBe(201)
    expect(again.status).toBe(200)
    expect(again.idea.id).toBe(first.idea.id)
    expect(again.idea.note).toBe('Try htmx for the board')
    expect(await db.select().from(ideas)).toHaveLength(1)
    expect(announced).toEqual([])
  })

  it('refuses a bad note, a non-http reference and a bad clientKey with 400', async () => {
    expect((await capture({ note: '   ' })).status).toBe(400)
    expect((await capture({ note: 'x'.repeat(4001) })).status).toBe(400)
    expect((await capture({ references: [{ url: 'javascript:alert(1)' }] })).status).toBe(400)
    expect((await capture({ references: Array.from({ length: 11 }, (_, i) => ({ url: `https://example.com/${i}` })) })).status).toBe(400)
    expect((await capture({ clientKey: 'not-a-uuid' })).status).toBe(400)
    expect(await db.select().from(ideas)).toHaveLength(0)
  })

  it('answers the 31st capture in an hour with 429 CaptureLimit; a repeat still gets its idea', async () => {
    const keys = Array.from({ length: 30 }, () => crypto.randomUUID())
    for (const clientKey of keys) {
      expect((await capture({ clientKey })).status).toBe(201)
    }
    const refused = await callApi(app, 'POST', base, { as: mia, body: { note: 'One too many', clientKey: crypto.randomUUID() } })
    expect(refused.status).toBe(429)
    expect(refused.headers.get('retry-after')).toMatch(/^\d+$/)
    expect((await refused.json()).data).toEqual({ code: 'rate_limited', reason: 'CaptureLimit' })
    expect((await capture({ clientKey: keys[0] })).status).toBe(200)

    // An hour later the window has moved on.
    await db.update(ideaCaptures).set({ createdAt: Date.now() - 61 * 60 * 1000 })
    expect((await capture()).status).toBe(201)
  })

  it('counts captures, not surviving ideas: deleting them does not make room (D6, R1-002)', async () => {
    for (let i = 0; i < 30; i++) {
      const { status, idea } = await capture()
      expect(status).toBe(201)
      expect((await callApi(app, 'DELETE', `${base}/${idea.id}`, { as: mia })).status).toBe(204)
    }
    expect(await db.select().from(ideas)).toHaveLength(0)

    const refused = await callApi(app, 'POST', base, { as: mia, body: { note: 'One too many', clientKey: crypto.randomUUID() } })

    expect(refused.status).toBe(429)
    expect((await refused.json()).data).toEqual({ code: 'rate_limited', reason: 'CaptureLimit' })
  })

  it('is 404 for a non-member', async () => {
    expect((await capture({}, eve)).status).toBe(404)
  })
})

describe('list and read (S2)', () => {
  it('lists newest first, filtered by state, and searches title, note and references (archived included)', async () => {
    const htmx = (await capture({ note: 'Board with htmx' })).idea
    const pod = (await capture({ note: 'Listen later', references: [{ url: 'https://pca.st/xyz', title: 'Local-first podcast' }] })).idea
    const old = (await capture({ note: 'Old thing\nabout 100% coverage' })).idea
    await db.update(ideas).set({ state: 'archived', archivedReason: 'Not now' }).where(eq(ideas.id, old.id))

    const list = async (query = '') => {
      const response = await callApi(app, 'GET', `${base}${query}`, { as: bob })
      expect(response.status).toBe(200)
      return (await response.json()) as { id: string, state: string }[]
    }
    expect((await list()).map(i => i.id)).toEqual([old.id, pod.id, htmx.id])
    expect((await list('?state=archived')).map(i => i.id)).toEqual([old.id])
    expect((await list('?q=HTMX')).map(i => i.id)).toEqual([htmx.id])
    expect((await list('?q=local-first')).map(i => i.id)).toEqual([pod.id])
    expect((await list('?q=pca.st')).map(i => i.id)).toEqual([pod.id])
    expect((await list('?q=100%25')).map(i => i.id)).toEqual([old.id])
    expect((await list('?q=nothing')).map(i => i.id)).toEqual([])
    expect((await callApi(app, 'GET', `${base}?state=done`, { as: bob })).status).toBe(400)
  })

  it('gets one with its references, for any member; another workspace\'s is 404', async () => {
    const { idea } = await capture({ note: 'See https://example.com' })
    const response = await callApi(app, 'GET', `${base}/${idea.id}`, { as: bob })
    expect(response.status).toBe(200)
    // The background start found no agent set up, so the idea is back to `new`, with why.
    expect(await response.json()).toEqual({ ...idea, round: 1, evaluationNote: 'The built-in agent is not set up', updatedAt: expect.any(Number) })
    expect((await callApi(app, 'GET', `/api/workspaces/evil/ideas/${idea.id}`, { as: eve })).status).toBe(404)
    expect((await callApi(app, 'GET', `${base}/missing`, { as: bob })).status).toBe(404)
  })
})

describe('delete (S2)', () => {
  it('lets the capturer, an admin and an owner delete; another member gets 403', async () => {
    const mine = (await capture({ note: 'https://example.com/x' }, mia)).idea
    expect((await callApi(app, 'DELETE', `${base}/${mine.id}`, { as: bob })).status).toBe(403)
    announced = []
    expect((await callApi(app, 'DELETE', `${base}/${mine.id}`, { as: mia, headers: tab })).status).toBe(204)
    expect(announced).toEqual([{ scope: 'ideas', ideaId: mine.id, origin: 'tab-1234abcd' }])
    expect(await db.select().from(ideaReferences)).toEqual([])
    expect((await callApi(app, 'GET', `${base}/${mine.id}`, { as: mia })).status).toBe(404)

    const byAdmin = (await capture({}, bob)).idea
    expect((await callApi(app, 'DELETE', `${base}/${byAdmin.id}`, { as: cat })).status).toBe(204)
    const byOwner = (await capture({}, bob)).idea
    expect((await callApi(app, 'DELETE', `${base}/${byOwner.id}`, { as: ana })).status).toBe(204)
    expect((await callApi(app, 'DELETE', `${base}/${byOwner.id}`, { as: ana })).status).toBe(404)
  })
})
