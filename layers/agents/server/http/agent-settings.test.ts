import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { createTestDb } from '#layers/core/server/db/testing'
import type { Db as Database } from '#layers/core/server/db/client'
import { callApi, makeTestApp } from '#layers/core/server/testing'
import type { App } from '#layers/core/server/app'
import type { User } from '#layers/auth/shared/session'
import { users } from '#layers/auth/server/db/schema'
import { workspaceMembers } from '#layers/workspace/server/db/schema'
import { AGENT_CAPS, AGENT_REFUSALS } from '../../shared/agent-settings'
import { agentRuns, agentSettings } from '../db/schema'
import { resultMessage, scriptedRuntime } from '../agent/runtime-testing'
import type { RunScript, ScriptedRuntime } from '../agent/runtime-testing'

const ana: User = { id: 'ana', email: 'ana@example.com', name: 'Ana' }
const ada: User = { id: 'ada', email: 'ada@example.com', name: 'Ada' }
const mia: User = { id: 'mia', email: 'mia@example.com', name: 'Mia' }
const bob: User = { id: 'bob', email: 'bob@example.com', name: 'Bob' }

const SECRET = 'an-agent-secret-that-is-long-enough-0123'
const KEY = 'sk-ant-api03-secret-key-material-wxyz'
const base = '/api/workspaces/acme/agent-settings'

let db: Database
let apps: App[]
let workspaceId: string
let agentId: string

function appWith(options: { secret?: string, script?: RunScript | ((o: never, i: number) => RunScript) } = {}): App & { runtime_: ScriptedRuntime } {
  const runtime = scriptedRuntime((options.script ?? [{ type: 'init', sessionId: 's1', apiKeySource: 'none' }, resultMessage()]) as RunScript)
  const app = makeTestApp(db, { agent: { secret: options.secret ?? SECRET, runtime: runtime.layer } })
  apps.push(app)
  return Object.assign(app, { runtime_: runtime })
}

const settings = (overrides: Record<string, unknown> = {}) => ({
  auth: 'subscription',
  model: 'sonnet',
  agentId,
  maxTurns: 30,
  maxBudgetUsd: 1,
  timeoutMinutes: 10,
  dailyBudgetUsd: 5,
  maxConcurrent: 2,
  ...overrides
})

beforeEach(async () => {
  apps = []
  db = await createTestDb()
  await db.insert(users).values([ana, ada, mia, bob].map(user => ({ ...user, passwordHash: 'x', emailVerifiedAt: new Date() })))
  const setup = appWith()
  const { workspace } = await (await callApi(setup, 'POST', '/api/workspaces', { as: ana, body: { name: 'Acme' } })).json()
  workspaceId = workspace.id
  await db.insert(workspaceMembers).values([
    { workspaceId, userId: ada.id, role: 'admin' },
    { workspaceId, userId: mia.id, role: 'member' }
  ])
  agentId = (await (await callApi(setup, 'POST', '/api/workspaces/acme/agents', { as: ana, body: { name: 'Scout' } })).json()).agent.id
})
afterEach(async () => {
  await Promise.all(apps.map(app => app.dispose()))
})

describe('agent settings: reading', () => {
  it('shows defaults before anything is saved, to owners and admins', async () => {
    const app = appWith()
    for (const as of [ana, ada]) {
      const response = await callApi(app, 'GET', base, { as })
      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({
        auth: 'subscription',
        model: 'sonnet',
        agentId: null,
        maxTurns: AGENT_CAPS.maxTurns.default,
        maxBudgetUsd: AGENT_CAPS.maxBudgetUsd.default,
        timeoutMinutes: AGENT_CAPS.timeoutMinutes.default,
        dailyBudgetUsd: AGENT_CAPS.dailyBudgetUsd.default,
        maxConcurrent: AGENT_CAPS.maxConcurrent.default,
        hasApiKey: false,
        apiKeyHint: null,
        secretConfigured: true,
        updatedAt: null
      })
    }
  })

  it('refuses members (403) and outsiders (404)', async () => {
    const app = appWith()
    const member = await callApi(app, 'GET', base, { as: mia })
    expect(member.status).toBe(403)
    expect((await member.json()).data.code).toBe('forbidden')
    expect((await callApi(app, 'GET', base, { as: bob })).status).toBe(404)
    expect((await callApi(app, 'GET', base)).status).toBe(401)
  })

  it('says whether NUXT_AGENT_SECRET is set (and long enough)', async () => {
    expect((await (await callApi(appWith({ secret: '' }), 'GET', base, { as: ana })).json()).secretConfigured).toBe(false)
    expect((await (await callApi(appWith({ secret: 'short' }), 'GET', base, { as: ana })).json()).secretConfigured).toBe(false)
    expect((await (await callApi(appWith(), 'GET', base, { as: ana })).json()).secretConfigured).toBe(true)
  })
})

describe('agent settings: saving', () => {
  it('lets only owners save (admins and members 403), and stores what was sent', async () => {
    const app = appWith()
    expect((await callApi(app, 'PUT', base, { as: ada, body: settings() })).status).toBe(403)
    expect((await callApi(app, 'PUT', base, { as: mia, body: settings() })).status).toBe(403)
    const saved = await callApi(app, 'PUT', base, { as: ana, body: settings({ model: 'opus', maxTurns: 12, maxBudgetUsd: 0.5, dailyBudgetUsd: 2.5, maxConcurrent: 3, timeoutMinutes: 5 }) })
    expect(saved.status).toBe(200)
    expect(await saved.json()).toMatchObject({ model: 'opus', agentId, maxTurns: 12, maxBudgetUsd: 0.5, dailyBudgetUsd: 2.5, maxConcurrent: 3, timeoutMinutes: 5, updatedAt: expect.any(Number) })
    expect(await (await callApi(app, 'GET', base, { as: ada })).json()).toMatchObject({ model: 'opus', maxTurns: 12 })
  })

  it('stores an API key encrypted and never sends it or its ciphertext back', async () => {
    const app = appWith()
    const saved = await callApi(app, 'PUT', base, { as: ana, body: settings({ auth: 'apiKey', apiKey: ` ${KEY} ` }) })
    expect(saved.status).toBe(200)
    const [row] = await db.select().from(agentSettings).where(eq(agentSettings.workspaceId, workspaceId))
    expect(row!.apiKeyCiphertext).toBeTruthy()
    expect(row!.apiKeyCiphertext).not.toContain(KEY)
    expect(row!.apiKeyHint).toBe('wxyz')
    const bodies = [await saved.text(), await (await callApi(app, 'GET', base, { as: ana })).text(), await (await callApi(app, 'GET', base, { as: ada })).text()]
    for (const body of bodies) {
      expect(body).not.toContain(KEY)
      expect(body).not.toContain(row!.apiKeyCiphertext!)
      expect(JSON.parse(body)).toMatchObject({ auth: 'apiKey', hasApiKey: true, apiKeyHint: 'wxyz' })
    }
    // Saving again without a key keeps the stored one.
    await callApi(app, 'PUT', base, { as: ana, body: settings({ auth: 'apiKey', model: 'haiku' }) })
    const [again] = await db.select().from(agentSettings).where(eq(agentSettings.workspaceId, workspaceId))
    expect(again!.apiKeyCiphertext).toBe(row!.apiKeyCiphertext)
  })

  it('answers 409 AgentSecretMissing for a key without NUXT_AGENT_SECRET, while subscription mode saves', async () => {
    const app = appWith({ secret: '' })
    const refused = await callApi(app, 'PUT', base, { as: ana, body: settings({ auth: 'apiKey', apiKey: KEY }) })
    expect(refused.status).toBe(409)
    expect((await refused.json()).data).toEqual({ code: 'conflict', reason: AGENT_REFUSALS.secretMissing })
    expect(await db.select().from(agentSettings)).toEqual([])
    expect((await callApi(app, 'PUT', base, { as: ana, body: settings() })).status).toBe(200)
  })

  it('refuses apiKey mode with no key stored or sent', async () => {
    const response = await callApi(appWith(), 'PUT', base, { as: ana, body: settings({ auth: 'apiKey' }) })
    expect(response.status).toBe(400)
  })

  it.each([
    ['maxTurns', 0], ['maxTurns', 201], ['maxTurns', 2.5],
    ['maxBudgetUsd', 0.04], ['maxBudgetUsd', 20.01],
    ['timeoutMinutes', 0], ['timeoutMinutes', 61],
    ['dailyBudgetUsd', 0.09], ['dailyBudgetUsd', 200.5],
    ['maxConcurrent', 0], ['maxConcurrent', 4],
    ['model', 'gpt'], ['auth', 'password']
  ])('refuses %s = %s with 400', async (field, value) => {
    const response = await callApi(appWith(), 'PUT', base, { as: ana, body: settings({ [field]: value }) })
    expect(response.status).toBe(400)
    expect((await response.json()).data.issues[0].path).toEqual([field])
  })

  it('accepts each bound at its edge', async () => {
    const app = appWith()
    for (const [field, { min, max }] of Object.entries(AGENT_CAPS)) {
      for (const value of [min, max]) {
        expect((await callApi(app, 'PUT', base, { as: ana, body: settings({ [field]: value }) })).status, `${field}=${value}`).toBe(200)
      }
    }
  })

  it('refuses a person, an unknown user or another workspace\'s agent as the acting agent (400)', async () => {
    const app = appWith()
    await callApi(app, 'POST', '/api/workspaces', { as: bob, body: { name: 'Other' } })
    const otherAgent = (await (await callApi(app, 'POST', '/api/workspaces/other/agents', { as: bob, body: { name: 'Elsewhere' } })).json()).agent.id
    for (const id of [mia.id, 'nobody', otherAgent]) {
      const response = await callApi(app, 'PUT', base, { as: ana, body: settings({ agentId: id }) })
      expect(response.status, id).toBe(400)
    }
    expect((await callApi(app, 'PUT', base, { as: ana, body: settings({ agentId: null }) })).status).toBe(200)
  })

  it('DELETE /api-key forgets the key and goes back to subscription (owners only)', async () => {
    const app = appWith()
    await callApi(app, 'PUT', base, { as: ana, body: settings({ auth: 'apiKey', apiKey: KEY }) })
    expect((await callApi(app, 'DELETE', `${base}/api-key`, { as: ada })).status).toBe(403)
    const removed = await callApi(app, 'DELETE', `${base}/api-key`, { as: ana })
    expect(removed.status).toBe(204)
    expect(await (await callApi(app, 'GET', base, { as: ana })).json()).toMatchObject({ auth: 'subscription', hasApiKey: false, apiKeyHint: null })
    const [row] = await db.select().from(agentSettings)
    expect(row!.apiKeyCiphertext).toBeNull()
  })
})

describe('agent settings: test', () => {
  it('runs one cheap turn with no tools and no key, and records its cost as a run without a session', async () => {
    const app = appWith({ script: [{ type: 'init', sessionId: 's1', apiKeySource: 'none' }, resultMessage({ costUsd: 0.0123 })] })
    const response = await callApi(app, 'POST', `${base}/test`, { as: ana })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true, apiKeySource: 'none', costUsd: 0.0123, error: null })
    const [options] = app.runtime_.calls
    expect(options).toMatchObject({ prompt: 'Reply with exactly: pong', tools: [], allowedTools: [], maxTurns: 1, maxBudgetUsd: 0.05, model: 'sonnet' })
    expect(options!.env).not.toHaveProperty('ANTHROPIC_API_KEY')
    expect(Object.keys(options!.env).every(k => ['PATH', 'HOME', 'LANG', 'TMPDIR'].includes(k))).toBe(true)
    expect(await db.select().from(agentRuns)).toEqual([expect.objectContaining({ sessionId: null, workspaceId, costUsd: 0.0123, turns: 1, endReason: 'success' })])
  })

  it('passes the decrypted key in apiKey mode, and never shows it in an error', async () => {
    const app = appWith({ script: [resultMessage({ subtype: 'error_during_execution', result: undefined, errors: [`Invalid API key ${KEY}`] })] })
    await callApi(app, 'PUT', base, { as: ana, body: settings({ auth: 'apiKey', apiKey: KEY }) })
    const response = await callApi(app, 'POST', `${base}/test`, { as: ana })
    const text = await response.text()
    expect(text).not.toContain(KEY)
    expect(JSON.parse(text)).toMatchObject({ ok: false, error: 'Invalid API key ••••' })
    expect(app.runtime_.calls[0]!.env.ANTHROPIC_API_KEY).toBe(KEY)
  })

  it('reports a runtime that fails to start', async () => {
    const response = await callApi(appWith({ script: { fail: 'spawn claude ENOENT' } }), 'POST', `${base}/test`, { as: ana })
    expect(await response.json()).toEqual({ ok: false, apiKeySource: null, costUsd: 0, error: 'spawn claude ENOENT' })
    expect(await db.select().from(agentRuns)).toEqual([expect.objectContaining({ endReason: 'failed' })])
  })

  it('answers 409 AgentNotConfigured when the stored key no longer decrypts (the secret changed)', async () => {
    await callApi(appWith(), 'PUT', base, { as: ana, body: settings({ auth: 'apiKey', apiKey: KEY }) })
    const app = appWith({ secret: 'a-different-agent-secret-also-long-enough' })
    const response = await callApi(app, 'POST', `${base}/test`, { as: ana })
    expect(response.status).toBe(409)
    expect((await response.json()).data.reason).toBe(AGENT_REFUSALS.notConfigured)
    expect(app.runtime_.calls).toEqual([])
  })

  it('takes a process slot: with 3 runs going, a fourth gets 429 AgentBusy', async () => {
    let open!: () => void
    const gate = new Promise<void>((resolve) => {
      open = resolve
    })
    const app = appWith({ script: { messages: [resultMessage()], after: gate } })
    const running = [1, 2, 3].map(() => callApi(app, 'POST', `${base}/test`, { as: ana }))
    while (app.runtime_.calls.length < 3) await new Promise(resolve => setTimeout(resolve, 5))
    const busy = await callApi(app, 'POST', `${base}/test`, { as: ana })
    expect(busy.status).toBe(429)
    expect((await busy.json()).data.reason).toBe(AGENT_REFUSALS.busy)
    open()
    expect((await Promise.all(running)).map(r => r.status)).toEqual([200, 200, 200])
    expect((await callApi(app, 'POST', `${base}/test`, { as: ana })).status).toBe(200)
  })

  it('is for owners only', async () => {
    const app = appWith()
    expect((await callApi(app, 'POST', `${base}/test`, { as: ada })).status).toBe(403)
    expect((await callApi(app, 'POST', `${base}/test`, { as: mia })).status).toBe(403)
    expect(app.runtime_.calls).toEqual([])
  })
})
