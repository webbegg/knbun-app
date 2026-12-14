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
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Effect } from 'effect'
import { AGENT_REFUSALS } from '../../shared/agent-settings'
import { agentRuns, agentSessions } from '../db/schema'
import type { AgentSettingsRecord } from '../domain/ports'
import { createAgentSettingsRepository } from '../infrastructure/agent-settings-repository'
import { createSessionRepository } from '../infrastructure/session-repository'
import { RunRegistry } from '../agent/run-registry'
import { resultMessage, scriptedRuntime } from '../agent/runtime-testing'
import type { RunScript, ScriptedRuntime } from '../agent/runtime-testing'
import type { RuntimeOptions } from '../agent/runtime'
import { seal } from '../agent/secret-box'
import { defaultAgentSettings } from '../usecases/agent-settings'

const ana: User = { id: 'ana', email: 'ana@example.com', name: 'Ana' }
const mia: User = { id: 'mia', email: 'mia@example.com', name: 'Mia' }
const bob: User = { id: 'bob', email: 'bob@example.com', name: 'Bob' }

let app: App
let db: Database
let workspaceId: string
let agentId: string
let projectId: string
let identifier: string
let announced: unknown[]

const base = '/api/workspaces/acme/sessions'
const tab = { [CLIENT_ID_HEADER]: 'tab-1234abcd' }
const json = async (response: Response) => response.json()

beforeEach(async () => {
  db = await createTestDb()
  await db.insert(users).values([ana, mia, bob].map(user => ({ ...user, passwordHash: 'x', emailVerifiedAt: new Date() })))
  const bus = createEventBus<Record<string, unknown>>()
  app = makeTestApp(db, { bus })
  workspaceId = (await json(await callApi(app, 'POST', '/api/workspaces', { as: ana, body: { name: 'Acme' } }))).workspace.id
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

  it('lists an idea-target session, for every member, with the idea\'s title as its label (M4 S1)', async () => {
    const now = Date.now()
    await createSessionRepository(db).create({
      id: 'evaluation-1', workspaceId, agentId, createdBy: 'ana', targetKind: 'idea', targetLabel: 'Try htmx for the board', targetIssueId: null, targetIdeaId: 'idea-1',
      teamId: null, projectId: null, tool: 'knbun', kind: 'evaluation', model: 'sonnet', createdAt: now, expiresAt: now + 100 * 365 * 86_400_000
    }, 200, now)

    for (const as of [ana, mia]) {
      const listed = await json(await callApi(app, 'GET', base, { as }))
      expect(listed).toEqual([expect.objectContaining({ id: 'evaluation-1', kind: 'evaluation', targetKind: 'idea', targetLabel: 'Try htmx for the board', issue: null, projectId: null, tool: 'knbun' })])
    }
    expect((await callApi(app, 'GET', `${base}/evaluation-1`, { as: mia })).status).toBe(200)
    expect((await callApi(app, 'GET', `${base}/evaluation-1`, { as: bob })).status).toBe(404)
  })

  it('rejects a malformed body with 400', async () => {
    expect((await callApi(app, 'POST', base, { as: ana, body: { target: { issue: identifier }, agentId, tool: 'cursor' } })).status).toBe(400)
    expect((await callApi(app, 'GET', `${base}?state=sleeping`, { as: ana })).status).toBe(400)
  })
})

describe('server sessions API (M3 S6)', () => {
  const SECRET = 'an-agent-secret-that-is-long-enough-0123'
  let db: Database
  let server: App
  let runtime: ScriptedRuntime
  let workspaceId: string
  let scoutId: string
  let launchId: string
  let root: string

  function build(script: RunScript | ((options: RuntimeOptions, index: number) => RunScript), secret = SECRET) {
    runtime = scriptedRuntime(script)
    server = makeTestApp(db, {
      agent: {
        secret,
        runtime: runtime.layer,
        sessionsDir: join(root, 'sessions'),
        env: { PATH: '/bin' },
        fetch: async () => new Response('{}', { status: 401, headers: { 'www-authenticate': 'Bearer realm="knbun"' } })
      }
    })
    return server
  }
  const settings = (overrides: Partial<AgentSettingsRecord> = {}) =>
    createAgentSettingsRepository(db).save({ ...defaultAgentSettings(workspaceId), agentId: scoutId, updatedAt: 1, updatedBy: 'ana', ...overrides })
  const start = (body: Record<string, unknown> = {}, as = ana) =>
    callApi(server, 'POST', base, { as, body: { target: { project: launchId }, tool: 'knbun', kind: 'chat', prompt: 'Hi there', ...body } })
  const settled = (id: string) => server.runtime.runPromise(Effect.flatMap(Effect.service(RunRegistry), registry => registry.settled(id)))
  const detail = async (id: string) => json(await callApi(server, 'GET', `${base}/${id}`, { as: ana }))
  const post = (id: string, action: string, body?: object, as = ana) => callApi(server, 'POST', `${base}/${id}/${action}`, { as, body })
  const rows = async () => db.select().from(agentSessions)

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), 'knbun-server-sessions-'))
    db = await createTestDb()
    await db.insert(users).values([ana, mia].map(user => ({ ...user, passwordHash: 'x', emailVerifiedAt: new Date() })))
    build([{ type: 'init', sessionId: 'sdk-1', apiKeySource: 'none' }, { type: 'assistant', content: [{ type: 'text', text: 'Hello!' }] }, resultMessage({ result: 'Hello!' })])
    workspaceId = (await json(await callApi(server, 'POST', '/api/workspaces', { as: ana, body: { name: 'Acme' } }))).workspace.id
    await db.insert(workspaceMembers).values({ workspaceId, userId: mia.id, role: 'member' })
    scoutId = (await json(await callApi(server, 'POST', '/api/workspaces/acme/agents', { as: ana, body: { name: 'Scout' } }))).agent.id
    launchId = (await json(await callApi(server, 'POST', '/api/workspaces/acme/projects', { as: ana, body: { name: 'Launch' } }))).id
    await settings()
  })
  afterEach(async () => {
    await server.dispose()
    rmSync(root, { recursive: true, force: true })
  })

  it('creates a chat and a research session: 201, no token, the first prompt stored as a prompt by the creator', async () => {
    for (const kind of ['chat', 'research']) {
      const response = await start({ kind })
      expect(response.status).toBe(201)
      const body = await json(response)
      expect(Object.keys(body)).toEqual(['session'])
      expect(body.session).toMatchObject({ tool: 'knbun', kind, targetKind: 'project', projectId: launchId, agent: { id: scoutId, name: 'Scout' } })
      await settled(body.session.id)
      const { activities } = await detail(body.session.id)
      expect(activities[0]).toMatchObject({ kind: 'prompt', body: 'Hi there', author: { id: 'ana', name: 'Ana' } })
    }
  })

  it('refuses a start by a limit with 429 and creates no session', async () => {
    await settings({ dailyBudgetUsd: 0.1 })
    await db.insert(agentRuns).values({ id: 'r', sessionId: null, workspaceId, startedAt: Date.now(), endedAt: Date.now(), endReason: 'success', costUsd: 0.1, turns: 1, durationMs: 1 })
    const response = await start()
    expect(response.status).toBe(429)
    expect((await json(response)).data).toEqual({ code: 'rate_limited', reason: AGENT_REFUSALS.budgetReached })
    expect(await rows()).toEqual([])
  })

  it('answers 409 AgentNotConfigured with no acting agent, and for apiKey mode with no key or an undecryptable one, creating nothing', async () => {
    await settings({ agentId: null })
    expect((await json(await start())).data.reason).toBe(AGENT_REFUSALS.notConfigured)
    await settings({ auth: 'apiKey', apiKeyCiphertext: null })
    expect((await json(await start())).data.reason).toBe(AGENT_REFUSALS.notConfigured)
    await settings({ auth: 'apiKey', apiKeyCiphertext: seal('some-other-secret-that-is-long-enough!!', workspaceId, 'sk-ant-x') })
    const response = await start()
    expect(response.status).toBe(409)
    expect((await json(response)).data.reason).toBe(AGENT_REFUSALS.notConfigured)
    expect(await rows()).toEqual([])
  })

  it('answers 409 AgentSecretMissing in apiKey mode without NUXT_AGENT_SECRET', async () => {
    await settings({ auth: 'apiKey', apiKeyCiphertext: seal(SECRET, workspaceId, 'sk-ant-x') })
    await server.dispose()
    build([resultMessage()], '')
    const response = await start()
    expect(response.status).toBe(409)
    expect((await json(response)).data.reason).toBe(AGENT_REFUSALS.secretMissing)
    expect(await rows()).toEqual([])
  })

  it('takes messages: 409 while running or final, nothing written when refused, and an awaiting chat takes the answer', async () => {
    await server.dispose()
    build((_, index) => index === 1 ? { messages: [], hang: true } : [resultMessage()])
    const { session } = await json(await start())
    await settled(session.id)
    expect((await post(session.id, 'messages', { body: 'Second' })).status).toBe(200)
    const busy = await post(session.id, 'messages', { body: 'Third' })
    expect(busy.status).toBe(409)
    expect((await json(busy)).data.reason).toBe('session_busy')
    expect((await post(session.id, 'stop')).status).toBe(200)
    expect((await detail(session.id)).activities.filter((a: { kind: string }) => a.kind === 'prompt')).toHaveLength(2)

    await db.update(agentSessions).set({ state: 'awaitingInput' })
    const answered = await post(session.id, 'messages', { body: 'Production' })
    expect(answered.status).toBe(200)
    expect((await json(answered)).state).toBe('active')
    await settled(session.id)

    expect((await post(session.id, 'complete')).status).toBe(200)
    const final = await post(session.id, 'messages', { body: 'Again' })
    expect(final.status).toBe(409)
    expect((await detail(session.id)).activities.filter((a: { kind: string }) => a.kind === 'prompt')).toHaveLength(3)
    expect((await post(session.id, 'messages', { body: '' })).status).toBe(400)
  })

  it('stops a run (409 when idle) and completes a chat (409 while running or final; "Ended by <name>" without a successful run)', async () => {
    await server.dispose()
    build({ messages: [], hang: true })
    const { session } = await json(await start())
    expect((await post(session.id, 'complete')).status).toBe(409)
    expect((await post(session.id, 'stop')).status).toBe(200)
    expect((await post(session.id, 'stop')).status).toBe(409)
    const completed = await post(session.id, 'complete')
    expect(completed.status).toBe(200)
    expect(await json(completed)).toMatchObject({ state: 'complete', outcome: 'success', summary: 'Ended by Ana' })
    expect((await post(session.id, 'complete')).status).toBe(409)
  })

  it('revoke aborts the running run and ends the session', async () => {
    await server.dispose()
    build({ messages: [], hang: true })
    const { session } = await json(await start())
    expect((await post(session.id, 'revoke')).status).toBe(204)
    const after = await detail(session.id)
    expect(after).toMatchObject({ state: 'error', running: false, summary: 'Revoked by Ana' })
    expect(after.activities.at(-1)).toMatchObject({ kind: 'error', body: 'Revoked by Ana' })
  })

  it('gives a member 403 on start, message, stop, complete and revoke', async () => {
    const { session } = await json(await start())
    await settled(session.id)
    expect((await start({}, mia)).status).toBe(403)
    for (const [action, body] of [['messages', { body: 'x' }], ['stop', undefined], ['complete', undefined], ['revoke', undefined]] as const) {
      expect((await post(session.id, action, body, mia)).status, action).toBe(403)
    }
    expect(await rows()).toHaveLength(1)
  })

  it('rejects a malformed server-session body with 400', async () => {
    for (const body of [{ prompt: '' }, { prompt: 'x'.repeat(4001) }, { kind: 'external' }, { agentId: 'x', prompt: undefined }]) {
      expect((await start(body)).status, JSON.stringify(body)).toBe(400)
    }
  })
})
