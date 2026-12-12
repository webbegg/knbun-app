import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createTestDb } from '#layers/core/server/db/testing'
import type { Db as Database } from '#layers/core/server/db/client'
import { callApi, makeTestApp } from '#layers/core/server/testing'
import type { App } from '#layers/core/server/app'
import type { User } from '#layers/auth/shared/session'
import { users } from '#layers/auth/server/db/schema'

// Parity with the old Nitro routes (server/api/workspaces/*): same paths, statuses and bodies.

const ana: User = { id: 'ana', email: 'ana@example.com', name: 'Ana' }
const bob: User = { id: 'bob', email: 'bob@example.com', name: 'Bob' }

let db: Database
let app: App

beforeEach(async () => {
  db = await createTestDb()
  await db.insert(users).values([
    { id: ana.id, email: ana.email, name: ana.name, passwordHash: 'x' },
    { id: bob.id, email: bob.email, name: bob.name, passwordHash: 'x' }
  ])
  app = makeTestApp(db)
})
afterEach(() => app.dispose())

const uuid = expect.stringMatching(/^[0-9a-f-]{36}$/)

describe('POST /api/workspaces', () => {
  it('creates the workspace with its first team: 201 { workspace, team }, slug derived from the trimmed name', async () => {
    const response = await callApi(app, 'POST', '/api/workspaces', { as: ana, body: { name: '  Acme Rocket ' } })
    expect(response.status).toBe(201)
    expect(await response.json()).toEqual({
      workspace: { id: uuid, name: 'Acme Rocket', slug: 'acme-rocket' },
      team: { id: uuid, name: 'Acme Rocket', key: 'AR' }
    })
  })

  it('keeps an explicit slug', async () => {
    const response = await callApi(app, 'POST', '/api/workspaces', { as: ana, body: { name: 'Acme', slug: 'acme-hq' } })
    expect(response.status).toBe(201)
    expect((await response.json()).workspace.slug).toBe('acme-hq')
  })

  it('answers a taken slug with 409 conflict', async () => {
    await callApi(app, 'POST', '/api/workspaces', { as: ana, body: { name: 'Acme' } })
    const response = await callApi(app, 'POST', '/api/workspaces', { as: bob, body: { name: 'Other', slug: 'acme' } })
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ statusCode: 409, statusMessage: 'That workspace URL is already taken', data: { code: 'conflict' } })
  })

  it.each([
    ['a reserved slug', { name: 'x', slug: 'settings' }, ['slug'], 'This URL is reserved'],
    ['a malformed slug', { name: 'x', slug: 'Bad Slug' }, ['slug'], 'Use lowercase letters, numbers and dashes'],
    ['a blank name', { name: '   ' }, ['name'], 'Enter a workspace name'],
    ['a name that makes no slug', { name: '!!' }, ['slug'], undefined]
  ])('answers %s with 400 invalid and its issue', async (_, body, path, message) => {
    const response = await callApi(app, 'POST', '/api/workspaces', { as: ana, body })
    expect(response.status).toBe(400)
    const json = await response.json()
    expect(json).toMatchObject({ statusCode: 400, statusMessage: 'Invalid request', data: { code: 'invalid' } })
    expect(json.data.issues).toContainEqual(message ? { path, message } : expect.objectContaining({ path }))
  })

  it('answers a missing name with 400 invalid', async () => {
    const response = await callApi(app, 'POST', '/api/workspaces', { as: ana, body: {} })
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ data: { code: 'invalid' } })
  })

  it('rejects a non-JSON body with 415', async () => {
    const response = await callApi(app, 'POST', '/api/workspaces', { as: ana, body: 'name=Acme', headers: { 'content-type': 'application/x-www-form-urlencoded' } })
    expect(response.status).toBe(415)
    expect(await response.json()).toMatchObject({ data: { code: 'unsupported_media_type' } })
  })

  it('requires a session', async () => {
    const response = await callApi(app, 'POST', '/api/workspaces', { body: { name: 'Acme' } })
    expect(response.status).toBe(401)
    expect(await response.json()).toMatchObject({ data: { code: 'unauthorized' } })
  })
})

describe('GET /api/workspaces', () => {
  it('lists only my workspaces, by name', async () => {
    await callApi(app, 'POST', '/api/workspaces', { as: ana, body: { name: 'Zeta' } })
    await callApi(app, 'POST', '/api/workspaces', { as: ana, body: { name: 'Acme' } })
    await callApi(app, 'POST', '/api/workspaces', { as: bob, body: { name: 'Bobco' } })

    const response = await callApi(app, 'GET', '/api/workspaces', { as: ana })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual([
      { id: uuid, name: 'Acme', slug: 'acme' },
      { id: uuid, name: 'Zeta', slug: 'zeta' }
    ])
  })

  it('answers [] without workspaces', async () => {
    const response = await callApi(app, 'GET', '/api/workspaces', { as: bob })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual([])
  })

  it('requires a session', async () => {
    expect((await callApi(app, 'GET', '/api/workspaces')).status).toBe(401)
  })
})

describe('GET /api/workspaces/:slug', () => {
  it('answers the shell for a member', async () => {
    await callApi(app, 'POST', '/api/workspaces', { as: ana, body: { name: 'Acme Rocket' } })

    const response = await callApi(app, 'GET', '/api/workspaces/acme-rocket', { as: ana })
    expect(response.status).toBe(200)
    const shell = await response.json()
    expect(shell).toEqual({
      workspace: { id: uuid, name: 'Acme Rocket', slug: 'acme-rocket' },
      role: 'owner',
      teams: [{
        id: uuid,
        name: 'Acme Rocket',
        key: 'AR',
        archived: false,
        states: expect.any(Array),
        memberIds: ['ana']
      }],
      members: [{ id: 'ana', name: 'Ana', kind: 'human' }],
      labels: [],
      projects: [],
      milestones: []
    })
    expect(shell.teams[0].states.map((s: { name: string }) => s.name)).toEqual(['Backlog', 'Todo', 'In Progress', 'In Review', 'Done', 'Canceled'])
    expect(shell.teams[0].states[0]).toEqual({ id: uuid, name: 'Backlog', type: 'backlog', color: '#bec2c8', position: 0 })
  })

  it('answers 404 to a non-member, so slugs cannot be probed', async () => {
    await callApi(app, 'POST', '/api/workspaces', { as: ana, body: { name: 'Acme' } })
    for (const slug of ['acme', 'missing']) {
      const response = await callApi(app, 'GET', `/api/workspaces/${slug}`, { as: bob })
      expect(response.status).toBe(404)
      expect(await response.json()).toMatchObject({ statusCode: 404, statusMessage: 'Workspace not found', data: { code: 'not_found' } })
    }
  })

  it('requires a session', async () => {
    expect((await callApi(app, 'GET', '/api/workspaces/acme')).status).toBe(401)
  })
})
