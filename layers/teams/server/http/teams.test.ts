import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createTestDb } from '#layers/core/server/db/testing'
import type { Db as Database } from '#layers/core/server/db/client'
import { createEventBus } from '#layers/core/server/realtime/bus'
import { CLIENT_ID_HEADER, membershipTopic, workspaceTopic } from '#layers/core/shared/realtime'
import { callApi, makeTestApp } from '#layers/core/server/testing'
import type { App } from '#layers/core/server/app'
import type { User } from '#layers/auth/shared/session'
import { users } from '#layers/auth/server/db/schema'
import { workspaceMembers } from '#layers/workspace/server/db/schema'

// Parity with the old Nitro routes (layers/teams/server/api/workspaces/[slug]/teams/...):
// same paths, statuses and bodies.

const ana: User = { id: 'ana', email: 'ana@example.com', name: 'Ana' }
const mia: User = { id: 'mia', email: 'mia@example.com', name: 'Mia' }
const bob: User = { id: 'bob', email: 'bob@example.com', name: 'Bob' }

let db: Database
let app: App
let workspaceId: string
/** What reached the workspace's topic and Ana's and Mia's membership topics, in order. */
let published: { message: Record<string, unknown> }[]

beforeEach(async () => {
  db = await createTestDb()
  await db.insert(users).values([ana, mia, bob].map(user => ({ ...user, passwordHash: 'x' })))
  const bus = createEventBus<Record<string, unknown>>()
  app = makeTestApp(db, { bus })
  workspaceId = (await (await callApi(app, 'POST', '/api/workspaces', { as: ana, body: { name: 'Acme Rocket' } })).json()).workspace.id // team AR
  await db.insert(workspaceMembers).values({ workspaceId, userId: mia.id, role: 'member' })
  published = []
  bus.subscribe([workspaceTopic(workspaceId), membershipTopic(workspaceId, ana.id), membershipTopic(workspaceId, mia.id)], message => published.push({ message }))
})
afterEach(() => app.dispose())

const uuid = expect.stringMatching(/^[0-9a-f-]{36}$/)
const base = '/api/workspaces/acme-rocket/teams'
const createDesign = (as = ana) => callApi(app, 'POST', base, { as, body: { name: ' Design ', key: 'des ' } })

describe('GET /teams', () => {
  it('lists every team with its members, to any member', async () => {
    await createDesign()
    const response = await callApi(app, 'GET', base, { as: mia })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual([
      { id: uuid, name: 'Acme Rocket', key: 'AR', archived: false, memberIds: ['ana'] },
      { id: uuid, name: 'Design', key: 'DES', archived: false, memberIds: ['ana'] }
    ])
  })

  it('answers outsiders with 404 and anonymous callers with 401', async () => {
    const outsider = await callApi(app, 'GET', base, { as: bob })
    expect(outsider.status).toBe(404)
    expect(await outsider.json()).toMatchObject({ statusMessage: 'Workspace not found', data: { code: 'not_found' } })
    expect((await callApi(app, 'GET', base)).status).toBe(401)
  })
})

describe('POST /teams', () => {
  it('creates: 201 with the team, name trimmed, key uppercased, creator in it; their streams reconnect', async () => {
    const response = await createDesign()
    expect(response.status).toBe(201)
    expect(await response.json()).toEqual({ id: uuid, name: 'Design', key: 'DES', archived: false, memberIds: ['ana'] })
    expect(published.map(p => p.message)).toEqual([{}])
  })

  it('answers a bad body with 400 invalid and its issues', async () => {
    const response = await callApi(app, 'POST', base, { as: ana, body: { name: '  ', key: 'B4D' } })
    expect(response.status).toBe(400)
    const body = await response.json()
    expect(body).toMatchObject({ statusCode: 400, statusMessage: 'Invalid request', data: { code: 'invalid' } })
    expect(body.data.issues).toEqual(expect.arrayContaining([
      { path: ['name'], message: 'Enter a team name' },
      { path: ['key'], message: 'Use 1 to 5 letters' }
    ]))
  })

  it('answers a taken key with 409, a member with 403, an outsider with 404', async () => {
    const taken = await callApi(app, 'POST', base, { as: ana, body: { name: 'Again', key: 'ar' } })
    expect(taken.status).toBe(409)
    expect(await taken.json()).toMatchObject({ statusMessage: 'Another team already uses the key AR', data: { code: 'conflict' } })

    const member = await createDesign(mia)
    expect(member.status).toBe(403)
    expect(await member.json()).toMatchObject({ statusMessage: 'Only owners and admins can create and rename teams', data: { code: 'forbidden' } })

    expect((await createDesign(bob)).status).toBe(404)
  })

  it('checks the session before the body: anonymous non-JSON gets 401, signed-in gets 415', async () => {
    expect((await callApi(app, 'POST', base, { body: 'name=x', headers: { 'content-type': 'text/plain' } })).status).toBe(401)
    expect((await callApi(app, 'POST', base, { as: ana, body: 'name=x', headers: { 'content-type': 'text/plain' } })).status).toBe(415)
  })
})

describe('PATCH /teams/:key', () => {
  it('renames (key in any case) and answers the team; the key cannot change', async () => {
    const response = await callApi(app, 'PATCH', `${base}/ar`, { as: ana, body: { name: ' Rocket ', key: 'XYZ' } })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ id: uuid, name: 'Rocket', key: 'AR', archived: false, memberIds: ['ana'] })
  })

  it('answers a missing team with 404, a member with 403, a blank name with 400', async () => {
    const missing = await callApi(app, 'PATCH', `${base}/NOPE`, { as: ana, body: { name: 'x' } })
    expect(missing.status).toBe(404)
    expect(await missing.json()).toMatchObject({ statusMessage: 'Team not found' })
    expect((await callApi(app, 'PATCH', `${base}/AR`, { as: mia, body: { name: 'x' } })).status).toBe(403)
    const blank = await callApi(app, 'PATCH', `${base}/AR`, { as: ana, body: { name: ' ' } })
    expect(blank.status).toBe(400)
    expect((await blank.json()).data).toMatchObject({ code: 'invalid', issues: [{ path: ['name'], message: 'Enter a team name' }] })
  })

  it('needs a session on every endpoint (401)', async () => {
    const anonymous = await Promise.all([
      callApi(app, 'PATCH', `${base}/AR`, { body: { name: 'x' } }),
      callApi(app, 'POST', `${base}/AR/archive`),
      callApi(app, 'DELETE', `${base}/AR/archive`),
      callApi(app, 'PUT', `${base}/AR/members/ana`),
      callApi(app, 'DELETE', `${base}/AR/members/ana`)
    ])
    expect(anonymous.map(r => r.status)).toEqual([401, 401, 401, 401, 401])
  })
})

describe('archive', () => {
  beforeEach(async () => {
    await createDesign()
    published = []
  })

  it('POST archives and DELETE unarchives, each answering the team and telling the workspace (tagged with the tab)', async () => {
    const archived = await callApi(app, 'POST', `${base}/DES/archive`, { as: ana, headers: { [CLIENT_ID_HEADER]: 'tab-1234abcd' } })
    expect(archived.status).toBe(200)
    expect(await archived.json()).toMatchObject({ key: 'DES', archived: true })

    const restored = await callApi(app, 'DELETE', `${base}/DES/archive`, { as: ana })
    expect(restored.status).toBe(200)
    expect(await restored.json()).toMatchObject({ key: 'DES', archived: false })

    expect(published.map(p => p.message)).toEqual([
      { scope: 'workspace', issues: false, origin: 'tab-1234abcd' },
      { scope: 'workspace', issues: false, origin: null }
    ])
  })

  it('keeps one team that is not archived (409), and is for owners and admins (403)', async () => {
    await callApi(app, 'POST', `${base}/DES/archive`, { as: ana })
    const last = await callApi(app, 'POST', `${base}/AR/archive`, { as: ana })
    expect(last.status).toBe(409)
    expect(await last.json()).toMatchObject({ statusMessage: 'A workspace needs at least one team that isn\'t archived' })

    const member = await callApi(app, 'DELETE', `${base}/DES/archive`, { as: mia })
    expect(member.status).toBe(403)
    expect(await member.json()).toMatchObject({ statusMessage: 'Only owners and admins can archive teams' })
  })

  it('freezes an archived team: renaming is 409', async () => {
    await callApi(app, 'POST', `${base}/DES/archive`, { as: ana })
    const frozen = await callApi(app, 'PATCH', `${base}/DES`, { as: ana, body: { name: 'Other' } })
    expect(frozen.status).toBe(409)
    expect(await frozen.json()).toMatchObject({ statusMessage: 'DES is archived. Unarchive it first.', data: { code: 'conflict' } })
  })
})

describe('team members', () => {
  it('PUT joins (204, empty) and DELETE leaves (204, empty); the member\'s streams reconnect', async () => {
    const joined = await callApi(app, 'PUT', `${base}/AR/members/mia`, { as: mia })
    expect(joined.status).toBe(204)
    expect(await joined.text()).toBe('')
    expect((await (await callApi(app, 'GET', base, { as: mia })).json())[0].memberIds).toEqual(['ana', 'mia'])

    const left = await callApi(app, 'DELETE', `${base}/AR/members/mia`, { as: mia })
    expect(left.status).toBe(204)
    expect(await left.text()).toBe('')
    expect(published.map(p => p.message)).toEqual([{}, {}])
  })

  it('answers a member moving someone else with 403, an outsider target with 404, someone not in the team with 404', async () => {
    const other = await callApi(app, 'PUT', `${base}/AR/members/ana`, { as: mia })
    expect(other.status).toBe(403)
    expect(await other.json()).toMatchObject({ statusMessage: 'Only owners and admins can add or remove other people' })

    const outsider = await callApi(app, 'PUT', `${base}/AR/members/bob`, { as: ana })
    expect(outsider.status).toBe(404)
    expect(await outsider.json()).toMatchObject({ statusMessage: 'Member not found' })

    const notIn = await callApi(app, 'DELETE', `${base}/AR/members/mia`, { as: ana })
    expect(notIn.status).toBe(404)
    expect(await notIn.json()).toMatchObject({ statusMessage: 'Not in this team' })
  })
})
