import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createTestDb } from '#layers/core/server/db/testing'
import type { Db as Database } from '#layers/core/server/db/client'
import { createEventBus } from '#layers/core/server/realtime/bus'
import { CLIENT_ID_HEADER, workspaceTopic } from '#layers/core/shared/realtime'
import { callApi, makeTestApp } from '#layers/core/server/testing'
import type { App } from '#layers/core/server/app'
import type { User } from '#layers/auth/shared/session'
import { users } from '#layers/auth/server/db/schema'
import { workspaceMembers } from '#layers/workspace/server/db/schema'

// Parity with the old Nitro routes (layers/projects/server/api/...): same paths, statuses and
// bodies, and the same workspace announcements.

const ana: User = { id: 'ana', email: 'ana@example.com', name: 'Ana' }
const mia: User = { id: 'mia', email: 'mia@example.com', name: 'Mia' }
const bob: User = { id: 'bob', email: 'bob@example.com', name: 'Bob' }

let app: App
let workspaceId: string
/** What reached the workspace topic. */
let announced: unknown[]

beforeEach(async () => {
  const db: Database = await createTestDb()
  await db.insert(users).values([ana, mia, bob].map(user => ({ ...user, passwordHash: 'x', emailVerifiedAt: new Date() })))
  const bus = createEventBus<Record<string, unknown>>()
  app = makeTestApp(db, { bus })
  workspaceId = (await (await callApi(app, 'POST', '/api/workspaces', { as: ana, body: { name: 'Acme' } })).json()).workspace.id
  await db.insert(workspaceMembers).values({ workspaceId, userId: mia.id, role: 'member' })
  announced = []
  bus.subscribe([workspaceTopic(workspaceId)], message => announced.push(message))
})
afterEach(() => app.dispose())

const base = '/api/workspaces/acme/projects'
const quiet = { scope: 'workspace', issues: false, origin: null }
const loud = { scope: 'workspace', issues: true, origin: null }
const create = async (body: object = { name: 'Launch' }) => {
  const project = (await (await callApi(app, 'POST', base, { as: ana, body })).json()) as { id: string }
  announced = []
  return project
}

describe('projects', () => {
  it('POST creates for any member: 201 with the summary, name trimmed, planned by default, tagged with the tab', async () => {
    const response = await callApi(app, 'POST', base, { as: mia, body: { name: '  Launch ' }, headers: { [CLIENT_ID_HEADER]: 'tab-1234abcd' } })
    expect(response.status).toBe(201)
    expect(await response.json()).toEqual({
      id: expect.any(String),
      name: 'Launch',
      status: 'planned',
      leadId: null,
      targetDate: null,
      repoUrl: null,
      description: '',
      progress: { completed: 0, total: 0 },
      createdAt: expect.any(Number),
      health: null,
      lastUpdateAt: null,
      memberIds: []
    })
    expect(announced).toEqual([{ ...quiet, origin: 'tab-1234abcd' }])
  })

  it('POST answers a bad body with 400 and its issues, a stranger lead with 400, a taken name with 409', async () => {
    const bad = await callApi(app, 'POST', base, { as: ana, body: { name: ' ', status: 'nope', targetDate: '2027-02-30' } })
    expect(bad.status).toBe(400)
    const body = await bad.json()
    expect(body).toMatchObject({ statusMessage: 'Invalid request', data: { code: 'invalid' } })
    expect(body.data.issues).toEqual(expect.arrayContaining([
      { path: ['name'], message: 'Enter a project name' },
      expect.objectContaining({ path: ['status'] }),
      { path: ['targetDate'], message: 'That date does not exist' }
    ]))

    const lead = await callApi(app, 'POST', base, { as: ana, body: { name: 'X', leadId: 'bob' } })
    expect(lead.status).toBe(400)
    expect(await lead.json()).toMatchObject({ statusMessage: 'The lead must be a member of this workspace', data: { code: 'invalid' } })

    await create()
    const taken = await callApi(app, 'POST', base, { as: ana, body: { name: 'launch' } })
    expect(taken.status).toBe(409)
    expect(await taken.json()).toMatchObject({ statusMessage: 'There is already a project called "launch"', data: { code: 'conflict' } })
  })

  it('GET lists and gets for members; outsiders and unknown ids get 404', async () => {
    const { id } = await create({ name: 'Launch', leadId: 'mia', targetDate: '2027-03-31' })
    const list = await callApi(app, 'GET', base, { as: mia })
    expect(list.status).toBe(200)
    expect(await list.json()).toEqual([expect.objectContaining({ id, name: 'Launch', leadId: 'mia', targetDate: '2027-03-31' })])

    const one = await callApi(app, 'GET', `${base}/${id}`, { as: mia })
    expect(one.status).toBe(200)
    expect(await one.json()).toMatchObject({ id, name: 'Launch' })

    const outsider = await callApi(app, 'GET', base, { as: bob })
    expect(outsider.status).toBe(404)
    expect(await outsider.json()).toMatchObject({ statusMessage: 'Workspace not found', data: { code: 'not_found' } })
    const missing = await callApi(app, 'GET', `${base}/nope`, { as: ana })
    expect(missing.status).toBe(404)
    expect(await missing.json()).toMatchObject({ statusMessage: 'Project not found' })
  })

  it('PATCH edits and clears, answering the summary; an empty patch is 400', async () => {
    const { id } = await create({ name: 'Launch', leadId: 'ana', targetDate: '2027-01-01' })
    const edited = await callApi(app, 'PATCH', `${base}/${id}`, { as: mia, body: { name: 'Liftoff', status: 'paused', leadId: null, targetDate: null } })
    expect(edited.status).toBe(200)
    expect(await edited.json()).toMatchObject({ id, name: 'Liftoff', status: 'paused', leadId: null, targetDate: null })
    expect(announced).toEqual([quiet])

    // Only declared fields are written: another workspace's id, the id and createdAt are dropped.
    const before = await (await callApi(app, 'GET', `${base}/${id}`, { as: ana })).json()
    const sneaky = await callApi(app, 'PATCH', `${base}/${id}`, { as: ana, body: { name: 'Moved', workspaceId: 'elsewhere', id: 'other', createdAt: 0 } })
    expect(await sneaky.json()).toEqual({ ...before, name: 'Moved' })
    expect((await (await callApi(app, 'GET', base, { as: ana })).json()).map((p: { id: string }) => p.id)).toEqual([id])

    const empty = await callApi(app, 'PATCH', `${base}/${id}`, { as: ana, body: { foo: 1 } })
    expect(empty.status).toBe(400)
    expect((await empty.json()).data.issues).toEqual([expect.objectContaining({ message: 'Nothing to update' })])

    await create({ name: 'Other' })
    const taken = await callApi(app, 'PATCH', `${base}/${id}`, { as: ana, body: { name: 'other' } })
    expect(taken.status).toBe(409)
    expect(await taken.json()).toMatchObject({ statusMessage: 'There is already a project called "other"', data: { code: 'conflict' } })
  })

  it('PATCH sets, returns and clears the repo URL; a rejected URL is 400', async () => {
    const { id } = await create()

    const set = await callApi(app, 'PATCH', `${base}/${id}`, { as: mia, body: { repoUrl: 'https://github.com/webbegg/knbun-app' } })
    expect(set.status).toBe(200)
    expect(await set.json()).toMatchObject({ repoUrl: 'https://github.com/webbegg/knbun-app' })
    expect(await (await callApi(app, 'GET', `${base}/${id}`, { as: ana })).json()).toMatchObject({ repoUrl: 'https://github.com/webbegg/knbun-app' })

    const refused = await callApi(app, 'PATCH', `${base}/${id}`, { as: mia, body: { repoUrl: 'ssh://-oProxyCommand=x/a' } })
    expect(refused.status).toBe(400)
    expect(await refused.json()).toMatchObject({ data: { code: 'invalid' } })

    const cleared = await callApi(app, 'PATCH', `${base}/${id}`, { as: mia, body: { repoUrl: null } })
    expect(await cleared.json()).toMatchObject({ repoUrl: null })
    expect((await callApi(app, 'POST', base, { as: ana, body: { name: 'With repo', repoUrl: 'https://github.com/a/b' } })).status).toBe(201)
    expect((await (await callApi(app, 'GET', base, { as: ana })).json()).find((p: { name: string }) => p.name === 'With repo')).toMatchObject({ repoUrl: null })
  })

  it('keeps the description as written, up to 10,000 characters', async () => {
    const { id } = await create()
    const written = '  # Plan\n\n- ship  \n'
    expect(await (await callApi(app, 'PATCH', `${base}/${id}`, { as: ana, body: { description: written } })).json()).toMatchObject({ description: written })
    expect((await callApi(app, 'PATCH', `${base}/${id}`, { as: ana, body: { description: 'x'.repeat(10_000) } })).status).toBe(200)
    const long = await callApi(app, 'POST', base, { as: ana, body: { name: 'Long', description: 'x'.repeat(10_001) } })
    expect(long.status).toBe(400)
    expect((await long.json()).data.issues).toEqual([{ path: ['description'], message: 'Use at most 10000 characters' }])
  })

  it('DELETE is for owners and admins (403 for members), 204 with no body, telling issues to reload', async () => {
    const { id } = await create()
    const member = await callApi(app, 'DELETE', `${base}/${id}`, { as: mia })
    expect(member.status).toBe(403)
    expect(await member.json()).toMatchObject({ statusMessage: 'Only owners and admins can delete projects', data: { code: 'forbidden' } })

    const deleted = await callApi(app, 'DELETE', `${base}/${id}`, { as: ana })
    expect(deleted.status).toBe(204)
    expect(await deleted.text()).toBe('')
    expect(announced).toEqual([loud])
    expect((await callApi(app, 'GET', `${base}/${id}`, { as: ana })).status).toBe(404)
  })

  it('GET issues answers the project\'s issues from the caller\'s teams', async () => {
    const { id } = await create()
    const issue = await callApi(app, 'POST', '/api/workspaces/acme/teams/ACM/issues', { as: ana, body: { title: 'Ship it', projectId: id } })
    expect(issue.status).toBe(201)
    const response = await callApi(app, 'GET', `${base}/${id}/issues`, { as: ana })
    expect(response.status).toBe(200)
    expect((await response.json()).map((i: { title: string }) => i.title)).toEqual(['Ship it'])
    // Mia isn't in the team.
    expect(await (await callApi(app, 'GET', `${base}/${id}/issues`, { as: mia })).json()).toEqual([])
    expect((await callApi(app, 'GET', `${base}/nope/issues`, { as: ana })).status).toBe(404)
  })
})

describe('project members', () => {
  it('PUT adds and DELETE removes (204, empty); only workspace members can be added (400)', async () => {
    const { id } = await create()
    const added = await callApi(app, 'PUT', `${base}/${id}/members/mia`, { as: mia })
    expect(added.status).toBe(204)
    expect(await added.text()).toBe('')
    expect((await (await callApi(app, 'GET', `${base}/${id}`, { as: ana })).json()).memberIds).toEqual(['mia'])

    const stranger = await callApi(app, 'PUT', `${base}/${id}/members/bob`, { as: ana })
    expect(stranger.status).toBe(400)
    expect(await stranger.json()).toMatchObject({ statusMessage: 'Only members of this workspace can be on its projects' })

    const removed = await callApi(app, 'DELETE', `${base}/${id}/members/mia`, { as: ana })
    expect(removed.status).toBe(204)
    expect(await removed.text()).toBe('')
    expect((await (await callApi(app, 'GET', `${base}/${id}`, { as: ana })).json()).memberIds).toEqual([])
    expect(announced).toEqual([quiet, quiet])
  })
})

describe('project updates', () => {
  it('POST posts (201) and sets the health; GET lists newest first', async () => {
    const { id } = await create()
    const posted = await callApi(app, 'POST', `${base}/${id}/updates`, { as: mia, body: { health: 'at_risk', body: '  Slipping ' } })
    expect(posted.status).toBe(201)
    expect(await posted.json()).toEqual({
      id: expect.any(String), projectId: id, authorId: 'mia', health: 'at_risk', body: 'Slipping', createdAt: expect.any(Number), editedAt: null
    })
    await callApi(app, 'POST', `${base}/${id}/updates`, { as: ana, body: { health: 'on_track', body: 'Back on track' } })

    const list = await callApi(app, 'GET', `${base}/${id}/updates`, { as: ana })
    expect(list.status).toBe(200)
    expect((await list.json()).map((u: { body: string }) => u.body)).toEqual(['Back on track', 'Slipping'])
    expect((await (await callApi(app, 'GET', `${base}/${id}`, { as: ana })).json()).health).toBe('on_track')
    expect(announced).toEqual([quiet, quiet])

    const bad = await callApi(app, 'POST', `${base}/${id}/updates`, { as: ana, body: { health: 'fine', body: ' ' } })
    expect(bad.status).toBe(400)
    expect((await bad.json()).data.issues).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: ['health'] }),
      { path: ['body'], message: 'Write what changed' }
    ]))
  })

  it('PATCH and DELETE are for the author only (403); edits stamp editedAt; DELETE is 204, then 404', async () => {
    const { id } = await create()
    const { id: updateId } = await (await callApi(app, 'POST', `${base}/${id}/updates`, { as: mia, body: { health: 'at_risk', body: 'Slipping' } })).json()

    const other = await callApi(app, 'PATCH', `${base}/${id}/updates/${updateId}`, { as: ana, body: { body: 'Mine now' } })
    expect(other.status).toBe(403)
    expect(await other.json()).toMatchObject({ statusMessage: 'Only the author can change this update', data: { code: 'forbidden' } })

    const edited = await callApi(app, 'PATCH', `${base}/${id}/updates/${updateId}`, { as: mia, body: { health: 'off_track' } })
    expect(edited.status).toBe(200)
    expect(await edited.json()).toMatchObject({ id: updateId, health: 'off_track', body: 'Slipping', editedAt: expect.any(Number) })
    const nothing = await callApi(app, 'PATCH', `${base}/${id}/updates/${updateId}`, { as: mia, body: { foo: 1 } })
    expect(nothing.status).toBe(400)
    expect((await nothing.json()).data.issues).toEqual([expect.objectContaining({ message: 'Nothing to update' })])

    expect((await callApi(app, 'DELETE', `${base}/${id}/updates/${updateId}`, { as: ana })).status).toBe(403)
    const deleted = await callApi(app, 'DELETE', `${base}/${id}/updates/${updateId}`, { as: mia })
    expect(deleted.status).toBe(204)
    expect(await deleted.text()).toBe('')
    const again = await callApi(app, 'DELETE', `${base}/${id}/updates/${updateId}`, { as: mia })
    expect(again.status).toBe(404)
    expect(await again.json()).toMatchObject({ statusMessage: 'Update not found' })
  })
})

describe('project milestones', () => {
  it('POST creates (201), PATCH renames or redates, DELETE is 204 telling issues to reload', async () => {
    const { id } = await create()
    const created = await callApi(app, 'POST', `${base}/${id}/milestones`, { as: mia, body: { name: ' Alpha ', targetDate: '2027-06-30' } })
    expect(created.status).toBe(201)
    const milestone = await created.json()
    expect(milestone).toEqual({ id: expect.any(String), projectId: id, name: 'Alpha', targetDate: '2027-06-30' })

    const renamed = await callApi(app, 'PATCH', `${base}/${id}/milestones/${milestone.id}`, { as: mia, body: { name: 'Beta', targetDate: null } })
    expect(renamed.status).toBe(200)
    expect(await renamed.json()).toEqual({ id: milestone.id, projectId: id, name: 'Beta', targetDate: null })

    const deleted = await callApi(app, 'DELETE', `${base}/${id}/milestones/${milestone.id}`, { as: mia })
    expect(deleted.status).toBe(204)
    expect(await deleted.text()).toBe('')
    expect(announced).toEqual([quiet, quiet, loud])
    const missing = await callApi(app, 'DELETE', `${base}/${id}/milestones/${milestone.id}`, { as: mia })
    expect(missing.status).toBe(404)
    expect(await missing.json()).toMatchObject({ statusMessage: 'Milestone not found' })
  })

  it('answers a bad body with 400, a taken name with 409, an empty patch with 400', async () => {
    const { id } = await create()
    const bad = await callApi(app, 'POST', `${base}/${id}/milestones`, { as: ana, body: { name: ' ', targetDate: '31/03/2027' } })
    expect(bad.status).toBe(400)
    expect((await bad.json()).data.issues).toEqual(expect.arrayContaining([
      { path: ['name'], message: 'Enter a milestone name' },
      expect.objectContaining({ path: ['targetDate'], message: 'Use a date like 2027-03-31' })
    ]))
    const { id: alpha } = await (await callApi(app, 'POST', `${base}/${id}/milestones`, { as: ana, body: { name: 'Alpha' } })).json()
    const taken = await callApi(app, 'POST', `${base}/${id}/milestones`, { as: ana, body: { name: 'alpha' } })
    expect(taken.status).toBe(409)
    expect(await taken.json()).toMatchObject({ statusMessage: 'This project already has a milestone called "alpha"', data: { code: 'conflict' } })
    const nothing = await callApi(app, 'PATCH', `${base}/${id}/milestones/${alpha}`, { as: ana, body: { foo: 1 } })
    expect(nothing.status).toBe(400)
    expect((await nothing.json()).data.issues).toEqual([expect.objectContaining({ message: 'Nothing to update' })])
    await callApi(app, 'POST', `${base}/${id}/milestones`, { as: ana, body: { name: 'Beta' } })
    const renamed = await callApi(app, 'PATCH', `${base}/${id}/milestones/${alpha}`, { as: ana, body: { name: 'beta' } })
    expect(renamed.status).toBe(409)
    expect(await renamed.json()).toMatchObject({ statusMessage: 'This project already has a milestone called "beta"' })
  })

  it('caps a project at 50 milestones', async () => {
    const { id } = await create()
    for (let n = 0; n < 50; n++) {
      expect((await callApi(app, 'POST', `${base}/${id}/milestones`, { as: ana, body: { name: `M${n}` } })).status).toBe(201)
    }
    const full = await callApi(app, 'POST', `${base}/${id}/milestones`, { as: ana, body: { name: 'One more' } })
    expect(full.status).toBe(400)
    expect(await full.json()).toMatchObject({ statusMessage: 'A project can have up to 50 milestones.' })
  })
})

describe('sessions', () => {
  it('checks the session first on every endpoint (401), then the body, then access', async () => {
    const p = `${base}/x`
    const anonymous = await Promise.all([
      callApi(app, 'GET', base),
      callApi(app, 'POST', base, { body: { name: '' } }),
      callApi(app, 'GET', p),
      callApi(app, 'PATCH', p, { body: { name: 'X' } }),
      callApi(app, 'DELETE', p),
      callApi(app, 'GET', `${p}/issues`),
      callApi(app, 'PUT', `${p}/members/mia`),
      callApi(app, 'DELETE', `${p}/members/mia`),
      callApi(app, 'GET', `${p}/updates`),
      callApi(app, 'POST', `${p}/updates`, { body: { health: 'on_track', body: 'x' } }),
      callApi(app, 'PATCH', `${p}/updates/u`, { body: { body: 'x' } }),
      callApi(app, 'DELETE', `${p}/updates/u`),
      callApi(app, 'POST', `${p}/milestones`, { body: { name: 'x' } }),
      callApi(app, 'PATCH', `${p}/milestones/m`, { body: { name: 'x' } }),
      callApi(app, 'DELETE', `${p}/milestones/m`)
    ])
    expect(anonymous.map(r => r.status)).toEqual(Array(15).fill(401))
    expect((await callApi(app, 'POST', base, { as: bob, body: { name: '' } })).status).toBe(400)
  })
})
