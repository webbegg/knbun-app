import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createTestDb } from '#layers/core/server/db/testing'
import type { Db as Database } from '#layers/core/server/db/client'
import { callApi, makeTestApp } from '#layers/core/server/testing'
import type { App } from '#layers/core/server/app'
import type { User } from '#layers/auth/shared/session'
import { users } from '#layers/auth/server/db/schema'
import { createTokenRepository } from '#layers/auth/server/infrastructure/token-repository'
import { authenticateToken } from '#layers/auth/server/usecases/tokens-testing'
import { workspaceMembers } from '#layers/workspace/server/db/schema'

// Parity with the old Nitro routes (layers/agents/server/api/...): same paths, statuses and bodies.

const ana: User = { id: 'ana', email: 'ana@example.com', name: 'Ana' }
const mia: User = { id: 'mia', email: 'mia@example.com', name: 'Mia' }
const bob: User = { id: 'bob', email: 'bob@example.com', name: 'Bob' }

let app: App
let db: Database

beforeEach(async () => {
  db = await createTestDb()
  await db.insert(users).values([ana, mia, bob].map(user => ({ ...user, passwordHash: 'x', emailVerifiedAt: new Date() })))
  app = makeTestApp(db)
  const { workspace } = await (await callApi(app, 'POST', '/api/workspaces', { as: ana, body: { name: 'Acme' } })).json()
  await db.insert(workspaceMembers).values({ workspaceId: workspace.id, userId: mia.id, role: 'member' })
})
afterEach(() => app.dispose())

const base = '/api/workspaces/acme/agents'
const tokenSummary = (userId: string, name: string) =>
  ({ id: expect.any(String), userId, name, prefix: expect.stringMatching(/^knbun_.{6}$/), createdAt: expect.any(Number), lastUsedAt: null })
const authenticates = async (token: string) => (await authenticateToken({ tokens: createTokenRepository(db) }, token)).userId

describe('agents', () => {
  it('POST creates an agent (201) with its first token, whose secret works and is shown only here', async () => {
    const response = await callApi(app, 'POST', base, { as: ana, body: { name: '  Claude ' } })
    expect(response.status).toBe(201)
    const { agent, token } = await response.json()
    expect(agent).toEqual({ id: expect.any(String), name: 'Claude', createdAt: expect.any(Number), tokens: [tokenSummary(agent.id, 'Default')] })

    const list = await callApi(app, 'GET', base, { as: ana })
    expect(list.status).toBe(200)
    const listed = await list.text()
    expect(JSON.parse(listed)).toEqual([agent])
    expect(listed).not.toContain(token)
    expect(await authenticates(token)).toBe(agent.id)
  })

  it('POST answers a bad name with 400 and its issues', async () => {
    for (const [name, message] of [[' ', 'Enter a name'], ['x'.repeat(49), 'Use at most 48 characters'], [' Me ', 'That name is reserved'], ['nobody', 'That name is reserved']]) {
      const response = await callApi(app, 'POST', base, { as: ana, body: { name } })
      expect(response.status).toBe(400)
      expect(await response.json()).toMatchObject({ statusMessage: 'Invalid request', data: { code: 'invalid', issues: [{ path: ['name'], message }] } })
    }
  })

  it('is for owners and admins: members get 403, outsiders and unknown agents 404', async () => {
    const member = await callApi(app, 'GET', base, { as: mia })
    expect(member.status).toBe(403)
    expect(await member.json()).toMatchObject({ statusMessage: 'Only workspace owners and admins can manage agents', data: { code: 'forbidden' } })
    expect((await callApi(app, 'POST', base, { as: mia, body: { name: 'Bot' } })).status).toBe(403)

    const outsider = await callApi(app, 'GET', base, { as: bob })
    expect(outsider.status).toBe(404)
    expect(await outsider.json()).toMatchObject({ statusMessage: 'Workspace not found', data: { code: 'not_found' } })

    const unknown = await callApi(app, 'POST', `${base}/mia/tokens`, { as: ana, body: { name: 'CI' } })
    expect(unknown.status).toBe(404)
    expect(await unknown.json()).toMatchObject({ statusMessage: 'Agent not found' })
  })

  it('DELETE removes the agent (204, empty) and its tokens stop working', async () => {
    const { agent, token } = await (await callApi(app, 'POST', base, { as: ana, body: { name: 'Claude' } })).json()
    expect((await callApi(app, 'DELETE', `${base}/${agent.id}`, { as: mia })).status).toBe(403)

    const removed = await callApi(app, 'DELETE', `${base}/${agent.id}`, { as: ana })
    expect(removed.status).toBe(204)
    expect(await removed.text()).toBe('')
    expect(await (await callApi(app, 'GET', base, { as: ana })).json()).toEqual([])
    await expect(authenticates(token)).rejects.toMatchObject({ code: 'unauthorized' })
    expect((await callApi(app, 'DELETE', `${base}/${agent.id}`, { as: ana })).status).toBe(404)
  })
})

describe('agent tokens', () => {
  it('POST issues a token (201) with its secret once; DELETE revokes it (204), then 404', async () => {
    const { agent } = await (await callApi(app, 'POST', base, { as: ana, body: { name: 'Claude' } })).json()
    const created = await callApi(app, 'POST', `${base}/${agent.id}/tokens`, { as: ana, body: { name: ' CI ' } })
    expect(created.status).toBe(201)
    const { token, summary } = await created.json()
    expect(summary).toEqual(tokenSummary(agent.id, 'CI'))
    expect(await authenticates(token)).toBe(agent.id)
    expect((await (await callApi(app, 'GET', base, { as: ana })).json())[0].tokens.map((t: { name: string }) => t.name)).toEqual(['Default', 'CI'])

    const bad = await callApi(app, 'POST', `${base}/${agent.id}/tokens`, { as: ana, body: { name: '' } })
    expect(bad.status).toBe(400)
    expect((await bad.json()).data.issues).toEqual([{ path: ['name'], message: 'Enter a name' }])

    expect((await callApi(app, 'DELETE', `${base}/${agent.id}/tokens/${summary.id}`, { as: mia })).status).toBe(403)
    const revoked = await callApi(app, 'DELETE', `${base}/${agent.id}/tokens/${summary.id}`, { as: ana })
    expect(revoked.status).toBe(204)
    expect(await revoked.text()).toBe('')
    await expect(authenticates(token)).rejects.toMatchObject({ code: 'unauthorized' })
    const again = await callApi(app, 'DELETE', `${base}/${agent.id}/tokens/${summary.id}`, { as: ana })
    expect(again.status).toBe(404)
    expect(await again.json()).toMatchObject({ statusMessage: 'Token not found', data: { code: 'not_found' } })
  })
})

describe('agent tokens across agents', () => {
  it('refuses to revoke one agent\'s token through another agent\'s path (404), and the token keeps working', async () => {
    const first = await (await callApi(app, 'POST', base, { as: ana, body: { name: 'Claude' } })).json()
    const second = await (await callApi(app, 'POST', base, { as: ana, body: { name: 'Gemini' } })).json()
    const crossed = await callApi(app, 'DELETE', `${base}/${second.agent.id}/tokens/${first.agent.tokens[0].id}`, { as: ana })
    expect(crossed.status).toBe(404)
    expect(await crossed.json()).toMatchObject({ statusMessage: 'Token not found' })
    expect(await authenticates(first.token)).toBe(first.agent.id)
  })
})

describe('sessions', () => {
  it('checks the session first on every endpoint (401), never a bearer token, then the body, then access', async () => {
    const { token } = await (await callApi(app, 'POST', base, { as: ana, body: { name: 'Claude' } })).json()
    const bearer = { authorization: `Bearer ${token}` }
    const anonymous = await Promise.all([
      callApi(app, 'GET', base, { headers: bearer }),
      callApi(app, 'POST', base, { body: { name: '' } }),
      callApi(app, 'DELETE', `${base}/x`),
      callApi(app, 'POST', `${base}/x/tokens`, { body: { name: 'x' } }),
      callApi(app, 'DELETE', `${base}/x/tokens/t`)
    ])
    expect(anonymous.map(r => r.status)).toEqual([401, 401, 401, 401, 401])
    expect((await callApi(app, 'POST', base, { as: bob, body: { name: '' } })).status).toBe(400)
  })
})
