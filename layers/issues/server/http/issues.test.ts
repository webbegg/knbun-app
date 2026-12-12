import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createTestDb } from '#layers/core/server/db/testing'
import type { Db as Database } from '#layers/core/server/db/client'
import { createEventBus } from '#layers/core/server/realtime/bus'
import type { EventBus } from '#layers/core/server/realtime/bus'
import { CLIENT_ID_HEADER } from '#layers/core/shared/realtime'
import { callApi, makeTestApp } from '#layers/core/server/testing'
import type { App } from '#layers/core/server/app'
import type { User } from '#layers/auth/shared/session'
import { users } from '#layers/auth/server/db/schema'

// Parity with the old Nitro routes (layers/issues/server/api/workspaces/[slug]/...): same
// paths, statuses and bodies.

const ana: User = { id: 'ana', email: 'ana@example.com', name: 'Ana' }
const bob: User = { id: 'bob', email: 'bob@example.com', name: 'Bob' }

let db: Database
let app: App
let bus: EventBus<Record<string, unknown>>
let published: { topic: string, message: Record<string, unknown> }[]

beforeEach(async () => {
  db = await createTestDb()
  await db.insert(users).values([
    { id: ana.id, email: ana.email, name: ana.name, passwordHash: 'x' },
    { id: bob.id, email: bob.email, name: bob.name, passwordHash: 'x' }
  ])
  bus = createEventBus()
  app = makeTestApp(db, { bus })
  await callApi(app, 'POST', '/api/workspaces', { as: ana, body: { name: 'Acme Rocket' } }) // team AR
  const teamId = (await (await callApi(app, 'GET', '/api/workspaces/acme-rocket', { as: ana })).json()).teams[0].id
  published = []
  bus.subscribe([`team:${teamId}`], message => published.push({ topic: `team:${teamId}`, message }))
})
afterEach(() => app.dispose())

const uuid = expect.stringMatching(/^[0-9a-f-]{36}$/)
const epoch = expect.any(Number)
const base = '/api/workspaces/acme-rocket'

const create = (body: unknown = { title: 'First' }, as = ana) => callApi(app, 'POST', `${base}/teams/AR/issues`, { as, body })

describe('POST /teams/:key/issues', () => {
  it('creates: 201 with the whole issue, numbered per team', async () => {
    const response = await create({ title: '  Fix login  ', priority: 2 })
    expect(response.status).toBe(201)
    expect(await response.json()).toEqual({
      id: uuid,
      teamId: uuid,
      number: 1,
      identifier: 'AR-1',
      title: 'Fix login',
      description: '',
      stateId: uuid,
      priority: 2,
      assigneeId: null,
      parentId: null,
      labelIds: [],
      projectId: null,
      milestoneId: null,
      creatorId: ana.id,
      createdAt: epoch,
      updatedAt: epoch,
      deletedAt: null,
      deletedBy: null
    })
    expect((await (await create()).json()).identifier).toBe('AR-2')
  })

  it('answers a bad body with 400 invalid and its issues', async () => {
    const response = await create({ title: '   ', priority: 9 })
    expect(response.status).toBe(400)
    const body = await response.json()
    expect(body).toMatchObject({ statusCode: 400, statusMessage: 'Invalid request', data: { code: 'invalid' } })
    expect(body.data.issues).toEqual(expect.arrayContaining([{ path: ['title'], message: 'Enter a title' }, { path: ['priority'], message: expect.any(String) }]))
  })

  it('refuses null where the field is not nullable, as zod did', async () => {
    for (const field of ['priority', 'stateId', 'description', 'labelIds']) {
      const response = await create({ title: 'n', [field]: null })
      expect(response.status).toBe(400)
      expect((await response.json()).data.issues.map((i: { path: string[] }) => i.path)).toEqual([[field]])
    }
    await create({ title: 'First' })
    const patch = await callApi(app, 'PATCH', `${base}/issues/AR-1`, { as: ana, body: { title: null, priority: 1 } })
    expect(patch.status).toBe(400)
    expect((await patch.json()).data.issues.map((i: { path: string[] }) => i.path)).toEqual([['title']])
  })

  it('answers a non-member with 404, so teams cannot be probed', async () => {
    const response = await create({ title: 'x' }, bob)
    expect(response.status).toBe(404)
    expect(await response.json()).toMatchObject({ statusMessage: 'Team not found', data: { code: 'not_found' } })
  })

  it('checks the session before the body: anonymous non-JSON gets 401', async () => {
    const anonymous = await callApi(app, 'POST', `${base}/teams/AR/issues`, { body: 'title=x', headers: { 'content-type': 'application/x-www-form-urlencoded' } })
    expect(anonymous.status).toBe(401)
    const signedIn = await callApi(app, 'POST', `${base}/teams/AR/issues`, { as: ana, body: 'title=x', headers: { 'content-type': 'text/plain' } })
    expect(signedIn.status).toBe(415)
  })

  it('tags the change with the tab that made it (and only a well-formed tab id)', async () => {
    await callApi(app, 'POST', `${base}/teams/AR/issues`, { as: ana, body: { title: 'x' }, headers: { [CLIENT_ID_HEADER]: 'tab-1234abcd' } })
    await callApi(app, 'POST', `${base}/teams/AR/issues`, { as: ana, body: { title: 'y' }, headers: { [CLIENT_ID_HEADER]: 'bad id!' } })
    expect(published.map(p => p.message)).toEqual([
      { scope: 'issue', teamKey: 'AR', identifier: 'AR-1', origin: 'tab-1234abcd' },
      { scope: 'issue', teamKey: 'AR', identifier: 'AR-2', origin: null }
    ])
  })
})

describe('issues of a team, one issue', () => {
  beforeEach(async () => {
    await create({ title: 'First' })
  })

  it('GET /teams/:key/issues lists them (team key in any case)', async () => {
    const response = await callApi(app, 'GET', `${base}/teams/ar/issues`, { as: ana })
    expect(response.status).toBe(200)
    expect((await response.json()).map((i: { identifier: string }) => i.identifier)).toEqual(['AR-1'])
    expect((await callApi(app, 'GET', `${base}/teams/AR/issues`, { as: bob })).status).toBe(404)
  })

  it('GET /issues/:identifier answers the issue, 404 for nonsense or strangers', async () => {
    const response = await callApi(app, 'GET', `${base}/issues/ar-1`, { as: ana })
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ identifier: 'AR-1', title: 'First' })
    for (const [path, as] of [[`${base}/issues/AR-9`, ana], [`${base}/issues/nonsense`, ana], [`${base}/issues/AR-1`, bob]] as const) {
      const missing = await callApi(app, 'GET', path, { as })
      expect(missing.status).toBe(404)
      expect(await missing.json()).toMatchObject({ statusMessage: 'Issue not found', data: { code: 'not_found' } })
    }
  })

  it('PATCH /issues/:identifier updates and answers the issue; an empty patch is 400', async () => {
    const response = await callApi(app, 'PATCH', `${base}/issues/AR-1`, { as: ana, body: { title: 'Renamed', priority: 1 } })
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ identifier: 'AR-1', title: 'Renamed', priority: 1 })
    const empty = await callApi(app, 'PATCH', `${base}/issues/AR-1`, { as: ana, body: {} })
    expect(empty.status).toBe(400)
    expect((await empty.json()).data.issues).toEqual([{ path: [], message: 'Nothing to update' }])
  })

  it('DELETE trashes and answers the issue; restore answers it back; changes are refused meanwhile', async () => {
    const deleted = await callApi(app, 'DELETE', `${base}/issues/AR-1`, { as: ana })
    expect(deleted.status).toBe(200)
    expect(await deleted.json()).toMatchObject({ identifier: 'AR-1', deletedAt: epoch, deletedBy: ana.id })

    const trash = await callApi(app, 'GET', `${base}/trash`, { as: ana })
    expect(trash.status).toBe(200)
    expect((await trash.json()).map((i: { identifier: string }) => i.identifier)).toEqual(['AR-1'])

    const refused = await callApi(app, 'PATCH', `${base}/issues/AR-1`, { as: ana, body: { title: 'x' } })
    expect(refused.status).toBe(409)
    expect(await refused.json()).toMatchObject({ statusMessage: 'AR-1 is deleted. Restore it first.', data: { code: 'conflict' } })

    const restored = await callApi(app, 'POST', `${base}/issues/AR-1/restore`, { as: ana })
    expect(restored.status).toBe(200)
    expect(await restored.json()).toMatchObject({ identifier: 'AR-1', deletedAt: null, deletedBy: null })
  })

  it('GET /trash of a workspace you are not in is 404', async () => {
    const response = await callApi(app, 'GET', `${base}/trash`, { as: bob })
    expect(response.status).toBe(404)
    expect(await response.json()).toMatchObject({ statusMessage: 'Workspace not found' })
  })
})

describe('comments and timeline', () => {
  beforeEach(async () => {
    await create({ title: 'First' })
  })

  it('POST comments: 201 with the comment; PATCH edits; DELETE is 204 with no body', async () => {
    const created = await callApi(app, 'POST', `${base}/issues/AR-1/comments`, { as: ana, body: { body: '  Hello  ' } })
    expect(created.status).toBe(201)
    const comment = await created.json()
    expect(comment).toEqual({ id: uuid, authorId: ana.id, body: 'Hello', createdAt: epoch, updatedAt: epoch })

    const edited = await callApi(app, 'PATCH', `${base}/issues/AR-1/comments/${comment.id}`, { as: ana, body: { body: 'Edited' } })
    expect(edited.status).toBe(200)
    expect(await edited.json()).toMatchObject({ id: comment.id, body: 'Edited' })

    const deleted = await callApi(app, 'DELETE', `${base}/issues/AR-1/comments/${comment.id}`, { as: ana })
    expect(deleted.status).toBe(204)
    expect(await deleted.text()).toBe('')
    // The issue's creation, then one per comment change.
    expect(published.map(p => p.message.scope)).toEqual(['issue', 'timeline', 'timeline', 'timeline'])
  })

  it('answers a blank comment with 400, someone else\'s with 403, a missing one with 404', async () => {
    const blank = await callApi(app, 'POST', `${base}/issues/AR-1/comments`, { as: ana, body: { body: '  ' } })
    expect(blank.status).toBe(400)
    expect((await blank.json()).data.issues).toEqual([{ path: ['body'], message: 'Write a comment' }])

    const { id } = await (await callApi(app, 'POST', `${base}/issues/AR-1/comments`, { as: ana, body: { body: 'Mine' } })).json()
    await db.run(`INSERT INTO workspace_members (workspace_id, user_id, role) SELECT id, 'bob', 'member' FROM workspaces`)
    await db.run(`INSERT INTO team_members (team_id, user_id) SELECT id, 'bob' FROM teams`)
    const theirs = await callApi(app, 'PATCH', `${base}/issues/AR-1/comments/${id}`, { as: bob, body: { body: 'Hijack' } })
    expect(theirs.status).toBe(403)
    expect(await theirs.json()).toMatchObject({ statusMessage: 'Only the author can change this comment', data: { code: 'forbidden' } })

    const missing = await callApi(app, 'DELETE', `${base}/issues/AR-1/comments/nope`, { as: ana })
    expect(missing.status).toBe(404)
    expect(await missing.json()).toMatchObject({ statusMessage: 'Comment not found' })
  })

  it('GET timeline: creation first, then activity and comments in time order', async () => {
    await callApi(app, 'PATCH', `${base}/issues/AR-1`, { as: ana, body: { priority: 3 } })
    await callApi(app, 'POST', `${base}/issues/AR-1/comments`, { as: ana, body: { body: 'Note' } })
    const response = await callApi(app, 'GET', `${base}/issues/AR-1/timeline`, { as: ana })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual([
      { kind: 'created', id: 'created', actorId: ana.id, createdAt: epoch },
      { kind: 'activity', id: uuid, actorId: ana.id, field: 'priority', from: '0', to: '3', createdAt: epoch },
      { kind: 'comment', id: uuid, authorId: ana.id, body: 'Note', createdAt: epoch, updatedAt: epoch }
    ])
  })
})
