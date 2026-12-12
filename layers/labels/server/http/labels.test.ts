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

// Parity with the old Nitro routes (layers/labels/server/api/...): same paths, statuses and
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

const base = '/api/workspaces/acme/labels'
const create = async (name: string, color = '#eb5757') =>
  (await (await callApi(app, 'POST', base, { as: ana, body: { name, color } })).json()) as { id: string }

describe('labels', () => {
  it('POST creates for any member: 201 with the label, name trimmed, color lowercased, tagged with the tab', async () => {
    const response = await callApi(app, 'POST', base, { as: mia, body: { name: '  Bug ', color: ' #EB5757 ' }, headers: { [CLIENT_ID_HEADER]: 'tab-1234abcd' } })
    expect(response.status).toBe(201)
    expect(await response.json()).toEqual({ id: expect.any(String), name: 'Bug', color: '#eb5757', issueCount: 0 })
    expect(announced).toEqual([{ scope: 'workspace', issues: false, origin: 'tab-1234abcd' }])
  })

  it('GET lists by name to any member; outsiders get 404', async () => {
    await create('Frontend')
    await create('Bug')
    const response = await callApi(app, 'GET', base, { as: mia })
    expect(response.status).toBe(200)
    expect((await response.json()).map((l: { name: string }) => l.name)).toEqual(['Bug', 'Frontend'])
    const outsider = await callApi(app, 'GET', base, { as: bob })
    expect(outsider.status).toBe(404)
    expect(await outsider.json()).toMatchObject({ statusMessage: 'Workspace not found', data: { code: 'not_found' } })
  })

  it('POST answers a bad body with 400 and its issues, a taken name with 409', async () => {
    const bad = await callApi(app, 'POST', base, { as: ana, body: { name: ' ', color: 'red; background:url(x)' } })
    expect(bad.status).toBe(400)
    const body = await bad.json()
    expect(body).toMatchObject({ statusMessage: 'Invalid request', data: { code: 'invalid' } })
    expect(body.data.issues).toEqual(expect.arrayContaining([
      { path: ['name'], message: 'Enter a label name' },
      { path: ['color'], message: 'Use a color like #eb5757' }
    ]))

    await create('Bug')
    const taken = await callApi(app, 'POST', base, { as: ana, body: { name: 'bug', color: '#4ea7fc' } })
    expect(taken.status).toBe(409)
    expect(await taken.json()).toMatchObject({ statusMessage: 'There is already a label called "bug"', data: { code: 'conflict' } })
  })

  it('PATCH renames or recolors and answers the label; an empty patch is 400, a missing label 404', async () => {
    const { id } = await create('Bug')
    const renamed = await callApi(app, 'PATCH', `${base}/${id}`, { as: mia, body: { name: 'Defect' } })
    expect(renamed.status).toBe(200)
    expect(await renamed.json()).toEqual({ id, name: 'Defect', color: '#eb5757', issueCount: 0 })

    const empty = await callApi(app, 'PATCH', `${base}/${id}`, { as: ana, body: {} })
    expect(empty.status).toBe(400)
    expect((await empty.json()).data.issues).toEqual([expect.objectContaining({ message: 'Nothing to update' })])

    const onlyUnknown = await callApi(app, 'PATCH', `${base}/${id}`, { as: ana, body: { foo: 1 } })
    expect(onlyUnknown.status).toBe(400)
    expect((await onlyUnknown.json()).data.issues).toEqual([expect.objectContaining({ message: 'Nothing to update' })])

    const tooLong = await callApi(app, 'PATCH', `${base}/${id}`, { as: ana, body: { name: 'x'.repeat(41) } })
    expect(tooLong.status).toBe(400)
    expect((await tooLong.json()).data.issues).toEqual([{ path: ['name'], message: 'Use at most 40 characters' }])

    // Only name and color are written: another workspace's id is dropped, the label stays here.
    const moved = await callApi(app, 'PATCH', `${base}/${id}`, { as: ana, body: { name: 'Moved', workspaceId: 'elsewhere', id: 'other' } })
    expect(await moved.json()).toEqual({ id, name: 'Moved', color: '#eb5757', issueCount: 0 })
    expect((await (await callApi(app, 'GET', base, { as: ana })).json()).map((l: { id: string }) => l.id)).toEqual([id])

    const missing = await callApi(app, 'PATCH', `${base}/nope`, { as: ana, body: { name: 'X' } })
    expect(missing.status).toBe(404)
    expect(await missing.json()).toMatchObject({ statusMessage: 'Label not found' })
  })

  it('DELETE is for owners and admins (403 for members), 204 with no body, telling issues to reload', async () => {
    const { id } = await create('Bug')
    announced = []
    const member = await callApi(app, 'DELETE', `${base}/${id}`, { as: mia })
    expect(member.status).toBe(403)
    expect(await member.json()).toMatchObject({ statusMessage: 'Only owners and admins can delete labels', data: { code: 'forbidden' } })

    const deleted = await callApi(app, 'DELETE', `${base}/${id}`, { as: ana })
    expect(deleted.status).toBe(204)
    expect(await deleted.text()).toBe('')
    expect(announced).toEqual([{ scope: 'workspace', issues: true, origin: null }])
    expect((await callApi(app, 'DELETE', `${base}/${id}`, { as: ana })).status).toBe(404)
  })

  it('checks the session first, then the body, then access', async () => {
    const anonymous = await Promise.all([
      callApi(app, 'GET', base),
      callApi(app, 'POST', base, { body: { name: '' } }),
      callApi(app, 'PATCH', `${base}/x`, { body: { name: 'X' } }),
      callApi(app, 'DELETE', `${base}/x`)
    ])
    expect(anonymous.map(r => r.status)).toEqual([401, 401, 401, 401])
    expect((await callApi(app, 'POST', base, { as: bob, body: { name: '' } })).status).toBe(400)
  })
})
