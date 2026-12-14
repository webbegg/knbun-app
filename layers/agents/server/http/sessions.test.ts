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

const ana: User = { id: 'ana', email: 'ana@example.com', name: 'Ana' }
const mia: User = { id: 'mia', email: 'mia@example.com', name: 'Mia' }
const bob: User = { id: 'bob', email: 'bob@example.com', name: 'Bob' }

let app: App
let agentId: string
let projectId: string
let identifier: string
let announced: unknown[]

const base = '/api/workspaces/acme/sessions'
const tab = { [CLIENT_ID_HEADER]: 'tab-1234abcd' }
const json = async (response: Response) => response.json()

beforeEach(async () => {
  const db: Database = await createTestDb()
  await db.insert(users).values([ana, mia, bob].map(user => ({ ...user, passwordHash: 'x', emailVerifiedAt: new Date() })))
  const bus = createEventBus<Record<string, unknown>>()
  app = makeTestApp(db, { bus })
  const workspaceId = (await json(await callApi(app, 'POST', '/api/workspaces', { as: ana, body: { name: 'Acme' } }))).workspace.id
  await db.insert(workspaceMembers).values({ workspaceId, userId: mia.id, role: 'member' })
  agentId = (await json(await callApi(app, 'POST', '/api/workspaces/acme/agents', { as: ana, body: { name: 'Claude' } }))).agent.id
  projectId = (await json(await callApi(app, 'POST', '/api/workspaces/acme/projects', { as: ana, body: { name: 'Launch' } }))).id
  identifier = (await json(await callApi(app, 'POST', '/api/workspaces/acme/teams/ACM/issues', { as: ana, body: { title: 'Welcome email', projectId } }))).identifier
  announced = []
  bus.subscribe([workspaceTopic(workspaceId)], message => announced.push(message))
})
afterEach(() => app.dispose())

const open = async (target: object = { issue: identifier }, as = ana) =>
  callApi(app, 'POST', base, { as, body: { target, agentId, tool: 'claude-code' }, headers: tab })

describe('sessions API (S5)', () => {
  it('POST opens a session: 201 with the session and its token, announced with the tab', async () => {
    const response = await open()

    expect(response.status).toBe(201)
    const { session, token } = await json(response)
    expect(token).toMatch(/^knbun_/)
    expect(session).toMatchObject({ state: 'pending', targetKind: 'issue', targetLabel: identifier, issue: identifier, projectId, agent: { id: agentId, name: 'Claude' }, tool: 'claude-code' })
    expect(announced).toEqual([{ scope: 'sessions', sessionId: session.id, projectId, origin: 'tab-1234abcd' }])
  })

  it('GET lists and reads sessions without their token', async () => {
    const { session, token } = await json(await open())

    const listed = await callApi(app, 'GET', `${base}?projectId=${projectId}&state=pending`, { as: ana })
    expect(listed.status).toBe(200)
    expect((await json(listed)).map((s: { id: string }) => s.id)).toEqual([session.id])
    expect((await json(await callApi(app, 'GET', `${base}?state=active`, { as: ana })))).toEqual([])

    const read = await callApi(app, 'GET', `${base}/${session.id}`, { as: ana })
    expect(read.status).toBe(200)
    const detail = await json(read)
    expect(detail).toMatchObject({ id: session.id, activities: [], artifacts: [] })
    expect(JSON.stringify(detail)).not.toContain(token)
    expect(await (await callApi(app, 'GET', base, { as: ana })).text()).not.toContain(token)
  })

  it('POST …/revoke ends it: 204, error "Revoked by Ana", announced', async () => {
    const { session } = await json(await open())
    announced = []

    const response = await callApi(app, 'POST', `${base}/${session.id}/revoke`, { as: ana, headers: tab })

    expect(response.status).toBe(204)
    expect(await json(await callApi(app, 'GET', `${base}/${session.id}`, { as: ana }))).toMatchObject({ state: 'error', summary: 'Revoked by Ana' })
    expect(announced).toEqual([{ scope: 'sessions', sessionId: session.id, projectId, origin: 'tab-1234abcd' }])
    expect((await callApi(app, 'POST', `${base}/${session.id}/revoke`, { as: ana })).status).toBe(409)
  })

  it('needs a session, membership, and an owner or admin to open or revoke', async () => {
    const { session } = await json(await open())

    expect((await callApi(app, 'GET', base)).status).toBe(401)
    expect((await callApi(app, 'GET', base, { as: bob })).status).toBe(404)
    expect((await callApi(app, 'GET', `${base}/${session.id}`, { as: bob })).status).toBe(404)
    expect((await open({ project: projectId }, mia)).status).toBe(403)
    expect((await callApi(app, 'POST', `${base}/${session.id}/revoke`, { as: mia })).status).toBe(403)
  })

  it('refuses an agent that isn\'t one of the workspace\'s, a target elsewhere, and a team the agent isn\'t in', async () => {
    for (const bad of ['ana', 'nobody']) {
      expect((await callApi(app, 'POST', base, { as: ana, body: { target: { project: projectId }, agentId: bad, tool: 'codex' } })).status).toBe(404)
    }
    expect((await open({ project: 'elsewhere' })).status).toBe(404)
    expect((await open({ issue: 'ZZZ-1' })).status).toBe(404)

    await callApi(app, 'POST', '/api/workspaces/acme/teams', { as: ana, body: { name: 'Design', key: 'DES' } })
    const design = (await json(await callApi(app, 'POST', '/api/workspaces/acme/teams/DES/issues', { as: ana, body: { title: 'Logo' } }))).identifier
    const refused = await open({ issue: design })
    expect(refused.status).toBe(409)
    expect((await json(refused)).message).toBe('Claude is not in team DES; add it to the team first')
  })

  it('shows an issue session only to its team; a project session to every member', async () => {
    const issueSession = (await json(await open())).session
    const projectSession = (await json(await open({ project: projectId }))).session

    expect((await json(await callApi(app, 'GET', base, { as: mia }))).map((s: { id: string }) => s.id)).toEqual([projectSession.id])
    expect((await callApi(app, 'GET', `${base}/${issueSession.id}`, { as: mia })).status).toBe(404)
    expect((await callApi(app, 'GET', `${base}/${projectSession.id}`, { as: mia })).status).toBe(200)
  })

  it('rejects a malformed body with 400', async () => {
    expect((await callApi(app, 'POST', base, { as: ana, body: { target: { issue: identifier }, agentId, tool: 'cursor' } })).status).toBe(400)
    expect((await callApi(app, 'GET', `${base}?state=sleeping`, { as: ana })).status).toBe(400)
  })
})
