import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Effect } from 'effect'
import { createTestDb } from '#layers/core/server/db/testing'
import type { Db } from '#layers/core/server/db/client'
import { callApi, makeTestApp } from '#layers/core/server/testing'
import { createEventBus } from '#layers/core/server/realtime/bus'
import type { App } from '#layers/core/server/app'
import type { User } from '#layers/auth/shared/session'
import { users } from '#layers/auth/server/db/schema'
import { teamMembers, workspaceMembers } from '#layers/workspace/server/db/schema'
import type { AgentSettingsRecord } from '#layers/agents/server/domain/ports'
import { createAgentSettingsRepository } from '#layers/agents/server/infrastructure/agent-settings-repository'
import { AgentSlots } from '#layers/agents/server/agent/slots'
import { resultMessage, scriptedRuntime } from '#layers/agents/server/agent/runtime-testing'
import type { RunScript, ScriptedRuntime } from '#layers/agents/server/agent/runtime-testing'
import { defaultAgentSettings } from '#layers/agents/server/usecases/agent-settings'
import { issueEventsOn } from '#layers/issues/server/infrastructure/issues-layers'
import { IssueHooks } from '#layers/issues/server/domain/ports'
import { createIssue } from '#layers/issues/server/usecases/issues'
import { READINESS_FIELDS } from '../../shared/readiness'
import { issueReadiness } from '../db/schema'
import { ReadinessWork } from '../infrastructure/readiness-work'
import { READINESS_AUTO_PER_HOUR, READINESS_JOB_BATCH, scorePendingReadiness } from './scoring'
import { createReadinessRepository } from '../infrastructure/readiness-repository'
import { eq } from 'drizzle-orm'

// Scoring an issue's readiness (M5 S3) through the whole app: Backlog issues are scored in the
// background on create and on a text change, within hourly limits; anyone who sees the issue
// can ask for a check; the score lives beside the issue.

const ana: User = { id: 'ana', email: 'ana@example.com', name: 'Ana' }
const mia: User = { id: 'mia', email: 'mia@example.com', name: 'Mia' }
const eve: User = { id: 'eve', email: 'eve@example.com', name: 'Eve' }
const SECRET = 'an-agent-secret-that-is-long-enough-0123'
const NOW = Date.UTC(2026, 11, 15, 12)
const HOUR = 60 * 60 * 1000

const prose = (text: string): RunScript => [{ type: 'assistant', content: [{ type: 'text', text }] }, resultMessage({ result: text })]
/** A model answer giving every field `score`, with `overrides`. */
const scored = (score: 0 | 1 | 2, overrides: Record<string, 0 | 1 | 2> = {}) =>
  prose(JSON.stringify(Object.fromEntries(READINESS_FIELDS.map(f => [f, { score: overrides[f] ?? score, reason: `About ${f}` }]))))

interface View { state: string, total: number | null, verdict: string | null, holding: string[], abstainReason: string | null, outOfDate: boolean, scores: Record<string, { score: number, reason: string }> | null }

describe('scoring readiness (M5 S3)', () => {
  let db: Db
  let app: App
  let runtime: ScriptedRuntime
  let root: string
  let workspaceId: string
  let agentId: string
  let teamKey: string
  /** What the decision model answers. */
  let answer: () => RunScript
  let published: Record<string, unknown>[]

  const api = (method: string, path: string, body?: object, as = ana) => callApi(app, method, `/api/workspaces/acme${path}`, { as, body })
  const saveSettings = (overrides: Partial<AgentSettingsRecord> = {}) =>
    createAgentSettingsRepository(db).save({ ...defaultAgentSettings(workspaceId), agentId, updatedAt: NOW, updatedBy: 'ana', ...overrides })
  const idle = () => app.runtime.runPromise(Effect.flatMap(Effect.service(ReadinessWork), work => work.settled()))
  const work = () => app.runtime.runPromise(Effect.service(ReadinessWork))
  const scorings = () => runtime.calls.filter(call => call.prompt.includes('ready'))
  const readiness = async (key: string, as = ana) => {
    const response = await api('GET', `/issues/${key}/readiness`, undefined, as)
    return { status: response.status, body: (await response.json()) as View | null }
  }
  const check = (key: string, as = ana) => api('POST', `/issues/${key}/readiness`, undefined, as)
  const create = async (title: string, extra: object = {}) => {
    const response = await api('POST', `/teams/${teamKey}/issues`, { title, description: 'Users cannot find old issues', ...extra })
    expect(response.status).toBe(201)
    return (await response.json()) as { id: string, identifier: string }
  }
  const edit = (key: string, patch: object) => api('PATCH', `/issues/${key}`, patch)
  const stateId = async (type: string) => {
    const shell = await (await api('GET', '')).json() as { teams: { key: string, states: { id: string, type: string }[] }[] }
    return shell.teams.find(t => t.key === teamKey)!.states.find(s => s.type === type)!.id
  }

  function build() {
    runtime = scriptedRuntime(() => answer())
    const bus = createEventBus<Record<string, unknown>>()
    app = makeTestApp(db, {
      bus: { ...bus, publish: (topic, event) => {
        published.push(event)
        bus.publish(topic, event)
      } },
      agent: {
        secret: SECRET, runtime: runtime.layer, sessionsDir: join(root, 'sessions'), reposDir: join(root, 'repos'),
        env: { PATH: '/usr/bin:/bin', HOME: '/home/knbun', LANG: 'C.UTF-8', TMPDIR: '/tmp' }, minuteMs: 60_000
      }
    })
  }

  beforeEach(async () => {
    db = await createTestDb()
    root = realpathSync(mkdtempSync(join(tmpdir(), 'knbun-readiness-')))
    published = []
    answer = () => scored(2)
    await db.insert(users).values([ana, mia, eve].map(u => ({ ...u, passwordHash: 'x', emailVerifiedAt: new Date() })))
    build()
    const created = await (await callApi(app, 'POST', '/api/workspaces', { as: ana, body: { name: 'Acme' } })).json()
    workspaceId = created.workspace.id
    teamKey = created.team.key
    await callApi(app, 'POST', '/api/workspaces', { as: eve, body: { name: 'Evil' } })
    await db.insert(workspaceMembers).values({ workspaceId, userId: mia.id, role: 'member' })
    // Issues are visible to the team's members: Mia is in the team, as a plain member.
    await db.insert(teamMembers).values({ teamId: created.team.id, userId: mia.id })
    agentId = (await (await api('POST', '/agents', { name: 'Scout' })).json()).agent.id
    await saveSettings()
  })
  afterEach(async () => {
    await app.dispose()
    rmSync(root, { recursive: true, force: true })
  })

  it('scores a new Backlog issue in the background: the verdict, the total and the fields holding it, beside the issue', async () => {
    answer = () => scored(2, { acceptance: 0 })
    const issue = await create('Add search')
    await idle()

    expect(scorings()).toHaveLength(1)
    expect(scorings()[0]!.prompt).toMatch(/<untrusted-data>[\s\S]*Add search[\s\S]*Users cannot find old issues[\s\S]*<\/untrusted-data>/)
    const { status, body } = await readiness(issue.identifier, mia)
    expect(status).toBe(200)
    expect(body).toMatchObject({ state: 'scored', total: 16, verdict: 'needsInfo', holding: ['acceptance'], outOfDate: false })
    expect(body!.scores!.acceptance).toEqual({ score: 0, reason: 'About acceptance' })
    // The issue's open views hear about it.
    expect(published).toContainEqual(expect.objectContaining({ scope: 'issue', identifier: issue.identifier }))
  })

  it('leaves an issue created outside Backlog alone, and answers null for it', async () => {
    const issue = await create('Fix the login page', { stateId: await stateId('unstarted') })
    await idle()
    expect(scorings()).toEqual([])
    expect((await readiness(issue.identifier)).body).toBeNull()
  })

  it('scores again after a text edit, not after another change, and says out of date meanwhile', async () => {
    const issue = await create('Add search')
    await idle()
    // An hour later: the hourly limit is not in the way.
    await app.runtime.runPromise(Effect.map(Effect.service(ReadinessWork), w => w.autoMarks.set(issue.id, Date.now() - HOUR - 1)))

    expect((await edit(issue.identifier, { priority: 2 })).status).toBe(200)
    await idle()
    expect(scorings()).toHaveLength(1)

    answer = () => scored(1)
    expect((await edit(issue.identifier, { description: 'Search by title and label' })).status).toBe(200)
    await idle()
    expect(scorings()).toHaveLength(2)
    expect((await readiness(issue.identifier)).body).toMatchObject({ state: 'scored', total: 9, verdict: 'needsInfo', outOfDate: false })
  })

  it('marks an issue edited again within the hour pending, without a model call; the job scores it once the hour has passed', async () => {
    const issue = await create('Add search')
    await idle()
    expect((await edit(issue.identifier, { title: 'Add search to the board' })).status).toBe(200)
    await idle()

    expect(scorings()).toHaveLength(1)
    expect((await readiness(issue.identifier)).body).toMatchObject({ state: 'pending', verdict: 'ready', outOfDate: true })

    await app.runtime.runPromise(scorePendingReadiness(Date.now()).pipe(Effect.provide(issueEventsOn(null))))
    await idle()
    expect(scorings()).toHaveLength(1)
    await app.runtime.runPromise(scorePendingReadiness(Date.now() + HOUR + 1).pipe(Effect.provide(issueEventsOn(null))))
    await idle()
    expect(scorings()).toHaveLength(2)
    expect((await readiness(issue.identifier)).body).toMatchObject({ state: 'scored', outOfDate: false })
  })

  it('never lets waiting checks it cannot run starve the others: trashed issues leave the queue, held ones are passed over (review)', async () => {
    const issues = []
    for (let i = 0; i <= READINESS_JOB_BATCH; i++) issues.push(await create(`Issue ${i}`))
    await idle()
    const scoredBefore = scorings().length
    const repository = createReadinessRepository(db)
    // The oldest waiting checks: a batch of issues then trashed, and the newest one, still live.
    for (const [index, issue] of issues.entries()) await repository.markPending(issue.id, 1000 + index)
    for (const issue of issues.slice(0, READINESS_JOB_BATCH)) expect((await api('DELETE', `/issues/${issue.identifier}`)).status).toBe(200)
    const live = issues.at(-1)!
    await app.runtime.runPromise(Effect.map(Effect.service(ReadinessWork), w => w.autoMarks.clear()))

    await app.runtime.runPromise(scorePendingReadiness(Date.now()).pipe(Effect.provide(issueEventsOn(null))))
    await idle()

    expect(scorings().length).toBe(scoredBefore + 1)
    expect((await readiness(live.identifier)).body).toMatchObject({ state: 'scored' })
    expect(await db.select().from(issueReadiness).where(eq(issueReadiness.state, 'pending'))).toEqual([])
  })

  it('stops automatic checks at the workspace\'s hourly limit, leaving them pending', async () => {
    const marks = (await work()).windows
    marks.set(workspaceId, Array.from({ length: READINESS_AUTO_PER_HOUR }, () => Date.now()))
    const issue = await create('Add search')
    await idle()
    expect(scorings()).toEqual([])
    expect((await readiness(issue.identifier)).body).toMatchObject({ state: 'pending' })
    expect(READINESS_AUTO_PER_HOUR).toBe(60)
  })

  it('lets anyone who sees the issue ask for a check, past the hourly limits; others get 404', async () => {
    const issue = await create('Add search')
    await idle()
    answer = () => scored(0)

    const asked = await check(issue.identifier, mia)
    expect(asked.status).toBe(200)
    expect(await asked.json()).toMatchObject({ state: 'pending' })
    await idle()
    expect(scorings()).toHaveLength(2)
    expect((await readiness(issue.identifier)).body).toMatchObject({ state: 'scored', total: 0 })

    expect((await check(issue.identifier, eve)).status).toBe(404)
    expect((await readiness(issue.identifier, eve)).status).toBe(404)
  })

  it('gives a team\'s verdicts by issue id, without unscored or trashed issues; outsiders get 404', async () => {
    answer = () => scored(2, { scope: 0 })
    const held = await create('Add search')
    const elsewhere = await create('Fix the login page', { stateId: await stateId('unstarted') })
    const trashed = await create('Old idea')
    await idle()
    expect((await api('DELETE', `/issues/${trashed.identifier}`)).status).toBe(200)

    const response = await api('GET', `/teams/${teamKey}/readiness`, undefined, mia)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ [held.id]: 'needsInfo' })
    expect(elsewhere.id).toBeTruthy()
    expect((await api('GET', `/teams/${teamKey}/readiness`, undefined, eve)).status).toBe(404)
  })

  it('starts one check for repeated presses of Check readiness within a minute (review: spend)', async () => {
    const issue = await create('Add search')
    await idle()
    // A check that waits on a busy agent stays pending: the presses after it find it waiting.
    const slots = await app.runtime.runPromise(Effect.map(Effect.service(AgentSlots), s => [s.take(workspaceId, 2)!, s.take(workspaceId, 2)!]))
    published = []
    for (let i = 0; i < 5; i++) expect((await check(issue.identifier, mia)).status).toBe(200)
    await idle()
    for (const release of slots) release()
    // Each check that starts announces its outcome once: one check, one change.
    expect(published.filter(e => e.scope === 'issue' && e.identifier === issue.identifier)).toHaveLength(1)
  })

  it('runs a press of Check readiness at once when the hourly limit holds the edit\'s own check (review)', async () => {
    const issue = await create('Add search')
    await idle()
    expect((await edit(issue.identifier, { title: 'Add search to the board' })).status).toBe(200)
    await idle()
    expect((await readiness(issue.identifier)).body).toMatchObject({ state: 'pending' })

    expect((await check(issue.identifier)).status).toBe(200)
    await idle()
    expect((await readiness(issue.identifier)).body).toMatchObject({ state: 'scored', outOfDate: false })
  })

  it('stores an unusable answer as abstained, keeping the earlier scores', async () => {
    const issue = await create('Add search')
    await idle()
    answer = () => prose('Looks fine to me')
    await check(issue.identifier)
    await idle()
    expect((await readiness(issue.identifier)).body).toMatchObject({ state: 'abstained', verdict: 'ready', total: 18, abstainReason: expect.stringContaining('valid score') })
  })

  it('stores and announces nothing for an automatic check while the built-in agent is not set up; a person\'s check says why', async () => {
    await saveSettings({ agentId: null })
    const issue = await create('Add search')
    await idle()
    expect(await db.select().from(issueReadiness)).toEqual([])
    expect(published.filter(e => e.scope === 'issue')).toHaveLength(1)

    await check(issue.identifier)
    await idle()
    expect((await readiness(issue.identifier)).body).toMatchObject({ state: 'abstained', abstainReason: expect.stringContaining('not set up') })
  })

  it('keeps a check pending when the agent is busy, for the job to try again', async () => {
    const slots = await app.runtime.runPromise(Effect.map(Effect.service(AgentSlots), s => [s.take(workspaceId, 2)!, s.take(workspaceId, 2)!]))
    const issue = await create('Add search')
    // The score finds the agent busy at once; the new issue's triage waits for a slot meanwhile.
    for (let i = 0; i < 200 && (await readiness(issue.identifier)).body === null; i++) await new Promise(resolve => setTimeout(resolve, 10))
    expect((await readiness(issue.identifier)).body).toMatchObject({ state: 'pending' })
    for (const release of slots) release()
    await idle()
  })

  it('never fails or holds up the issue write: a model that breaks, or a hook that dies', async () => {
    answer = () => {
      throw new Error('model on fire')
    }
    expect((await create('Add search')).identifier).toBeTruthy()
    await idle()

    const dying = { onCreated: () => Effect.die(new Error('hook on fire')), onUpdated: () => Effect.void }
    const created = await app.runtime.runPromise(createIssue(ana.id, 'acme', teamKey, Effect.succeed({ title: 'Still created', priority: 0 } as never)).pipe(
      Effect.provideService(IssueHooks, dying), Effect.provide(issueEventsOn(null))
    ) as never) as { identifier: string }
    expect(created.identifier).toBeTruthy()
    // The dying hook stored nothing for the second issue.
    expect((await db.select().from(issueReadiness)).length).toBeLessThanOrEqual(1)
  })
})
