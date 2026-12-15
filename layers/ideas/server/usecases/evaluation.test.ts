import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Effect } from 'effect'
import { and, eq, isNull, sql } from 'drizzle-orm'
import { createTestDb } from '#layers/core/server/db/testing'
import type { Db } from '#layers/core/server/db/client'
import { callApi, makeTestApp } from '#layers/core/server/testing'
import { createEventBus } from '#layers/core/server/realtime/bus'
import type { App } from '#layers/core/server/app'
import { liveUpdatesOn } from '#layers/core/server/realtime/live-updates'
import type { User } from '#layers/auth/shared/session'
import { apiTokens, users } from '#layers/auth/server/db/schema'
import { workspaceMembers } from '#layers/workspace/server/db/schema'
import { agentRuns, agentSessionActivities, agentSessions } from '#layers/agents/server/db/schema'
import type { AgentSettingsRecord } from '#layers/agents/server/domain/ports'
import { createAgentSettingsRepository } from '#layers/agents/server/infrastructure/agent-settings-repository'
import { createSessionRepository } from '#layers/agents/server/infrastructure/session-repository'
import { AgentSlots } from '#layers/agents/server/agent/slots'
import { RunRegistry } from '#layers/agents/server/agent/run-registry'
import { resultMessage, scriptedRuntime } from '#layers/agents/server/agent/runtime-testing'
import type { RunScript, ScriptedRuntime } from '#layers/agents/server/agent/runtime-testing'
import type { RuntimeMessage, RuntimeOptions } from '#layers/agents/server/agent/runtime'
import { defaultAgentSettings } from '#layers/agents/server/usecases/agent-settings'
import { reconcileRuns, utcDayStart } from '#layers/agents/server/usecases/runner'
import { connectMcp } from '#layers/agents/server/mcp/testing'
import { EVALUATION_SESSION_TOOLS } from '#layers/agents/shared/sessions'
import { ideaProposals, ideas } from '../db/schema'
import { createIdeaRepository } from '../infrastructure/idea-repository'
import { IdeaWork } from '../infrastructure/idea-work'
import { RETRY_AFTER_FAILURE_MS, RETRY_AFTER_START_MS } from '../../shared/evaluation-outcome'
import { applyEvaluationEvent } from './evaluation-lifecycle'
import { EVALUATION_PROMPT, retryEvaluations, startEvaluation } from './evaluation'
import { deleteIdea } from './ideas'
import { AgentSessions } from '#layers/agents/server/domain/ports'

// An idea's evaluation (M4 S4) through the whole app: the real runner, hooks and /mcp, over
// the scripted runtime. A scripted run acts as the agent by calling /mcp with its own token.

const ana: User = { id: 'ana', email: 'ana@example.com', name: 'Ana' }
const mia: User = { id: 'mia', email: 'mia@example.com', name: 'Mia' }
const SECRET = 'an-agent-secret-that-is-long-enough-0123'
const NOW = Date.UTC(2026, 11, 14, 12)
const DAY = 24 * 60 * 60 * 1000

const init = (sessionId = 'sdk-1'): RuntimeMessage => ({ type: 'init', sessionId, apiKeySource: 'none' })
const knbun401 = () => new Response('{}', { status: 401, headers: { 'www-authenticate': 'Bearer realm="knbun"' } })
const prose = (text: string): RunScript => [{ type: 'assistant', content: [{ type: 'text', text }] }, resultMessage({ result: text })]
const axes = {
  fit: { level: 'high', reason: 'It matches the board work' },
  evidence: { level: 'medium', reason: 'One talk' },
  effort: { level: 'low', reason: 'About a day' },
  reversibility: { level: 'high', reason: 'Easy to undo' }
}
const discard = { kind: 'discard', why: 'Not now', changes: ['Nothing changes'], axes, payload: { reason: 'Out of scope' } }

type Mcp = Awaited<ReturnType<typeof connectMcp>>

describe('idea evaluation (S4)', () => {
  let db: Db
  let app: App
  let runtime: ScriptedRuntime
  let root: string
  let sessionsDir: string
  let workspaceId: string
  let agentId: string
  let projectId: string
  /** What a run that is not the decision model does; `index` counts those runs. */
  let evaluate: (options: RuntimeOptions, index: number) => RunScript
  /** What the decision model answers. */
  let decide: () => RunScript
  let evaluations: number
  let announced: number
  /** What a scripted agent's own /mcp calls threw: none, if the test is right. */
  let actFailures: unknown[]

  const api = (method: string, path: string, body?: object, as = ana) => callApi(app, method, `/api/workspaces/acme${path}`, { as, body })
  const run = <A, E, R>(effect: Effect.Effect<A, E, R>) => app.runtime.runPromise(effect.pipe(Effect.provide(liveUpdatesOn(null))) as never) as Promise<A>
  const settledRun = (id: string) => app.runtime.runPromise(Effect.flatMap(Effect.service(RunRegistry), registry => registry.settled(id)))
  const saveSettings = (overrides: Partial<AgentSettingsRecord> = {}) =>
    createAgentSettingsRepository(db).save({ ...defaultAgentSettings(workspaceId), agentId, updatedAt: NOW, updatedBy: 'ana', ...overrides })
  const until = async (ready: () => boolean | Promise<boolean>) => {
    for (let i = 0; i < 400 && !(await ready()); i++) await new Promise(resolve => setTimeout(resolve, 5))
    expect(await ready()).toBe(true)
  }
  /** Waits for the background starts, then for every run to have recorded its end. */
  const idle = async () => {
    await app.runtime.runPromise(Effect.flatMap(Effect.service(IdeaWork), work => work.settled()))
    for (const session of await db.select().from(agentSessions)) await settledRun(session.id)
  }
  const evaluationCalls = () => runtime.calls.filter(call => call.model !== 'haiku')

  const idea = async (id: string) => (await db.select().from(ideas).where(eq(ideas.id, id)))[0]!
  const sessionsOf = async (id: string) => await db.select().from(agentSessions).where(eq(agentSessions.targetIdeaId, id))
  const activities = async (sessionId: string) => (await db.select().from(agentSessionActivities).where(eq(agentSessionActivities.sessionId, sessionId)).orderBy(agentSessionActivities.createdAt))
    .map(a => ({ kind: a.kind, body: a.body, authorId: a.authorId }))
  const near = (value: number | null, expected: number, within = 5000) => value !== null && Math.abs(value - expected) <= within

  async function capture(note = 'Try htmx for the board\nhttps://example.com/htmx', as = mia) {
    const response = await api('POST', '/ideas', { note, clientKey: crypto.randomUUID() }, as)
    expect(response.status).toBe(201)
    return (await response.json()) as { id: string, title: string, state: string }
  }

  /** An idea stored directly: no background start. */
  async function store(state: 'new' | 'evaluating' | 'proposed' | 'resolved' | 'archived' = 'new', fields: Partial<typeof ideas.$inferInsert> = {}) {
    const id = crypto.randomUUID()
    const at = Date.now()
    await createIdeaRepository(db).capture({ id, workspaceId, createdBy: 'mia', clientKey: crypto.randomUUID(), title: 'Stored idea', note: 'Stored idea', retryAt: null, at }, [], { max: 1000, since: 0 })
    if (state !== 'new' || Object.keys(fields).length > 0) await db.update(ideas).set({ state, ...fields }).where(eq(ideas.id, id))
    return id
  }

  /** An evaluation session stored directly, in `state`. */
  async function storeSession(ideaId: string, state: 'pending' | 'active' | 'awaitingInput' | 'error', runningSince: number | null = null) {
    const id = crypto.randomUUID()
    const now = Date.now()
    await createSessionRepository(db).create({
      id, workspaceId, agentId, createdBy: 'ana', targetKind: 'idea', targetLabel: 'Stored idea', targetIssueId: null, targetIdeaId: ideaId,
      teamId: null, projectId: null, tool: 'knbun', kind: 'evaluation', model: 'sonnet', createdAt: now, expiresAt: now + 100 * 365 * DAY
    }, 200, now)
    await db.update(agentSessions).set({ state, runningSince }).where(eq(agentSessions.id, id))
    return id
  }

  /** A scripted run that acts as the agent over its own /mcp token, then ends with `end`. */
  const acting = (act: (mcp: Mcp, options: RuntimeOptions) => Promise<void>, end: RuntimeMessage[] = [init(), resultMessage({ result: 'Done' })]) => (options: RuntimeOptions): RunScript => ({
    messages: end,
    after: connectMcp(app.mcp, (options.mcpServers!.knbun!.headers.Authorization ?? '').replace('Bearer ', '')).then(mcp => act(mcp, options)).catch((error: unknown) => {
      actFailures.push(error)
    })
  })
  const research = async (mcp: Mcp) => {
    const created = await mcp.call('create_doc', { title: 'Research: htmx', body: 'Sources: https://example.com/htmx. Unknown: licence.', kind: 'research' })
    expect(created.isError, created.text).toBe(false)
    return created.json().id as string
  }
  const submitting = (end?: RuntimeMessage[]) => acting(async (mcp) => {
    const result = await mcp.call('submit_proposals', { researchDocumentId: await research(mcp), answer: 'Yes: htmx fits the board.', proposals: [discard] })
    expect(result.isError, result.text).toBe(false)
  }, end)

  function build(options: { secret?: string, minuteMs?: number } = {}) {
    runtime = scriptedRuntime(runOptions => runOptions.model === 'haiku' ? decide() : evaluate(runOptions, evaluations++))
    const bus = createEventBus<Record<string, unknown>>()
    app = makeTestApp(db, {
      bus: {
        ...bus,
        publish: (topic, event) => {
          if (event.scope === 'ideas') announced++
          bus.publish(topic, event)
        }
      },
      agent: {
        secret: options.secret ?? SECRET,
        runtime: runtime.layer,
        sessionsDir,
        reposDir: join(root, 'repos'),
        env: { PATH: '/usr/bin:/bin', HOME: '/home/knbun', LANG: 'C.UTF-8', TMPDIR: '/tmp' },
        fetch: async () => knbun401(),
        minuteMs: options.minuteMs ?? 60_000
      }
    })
  }

  beforeEach(async () => {
    db = await createTestDb()
    root = realpathSync(mkdtempSync(join(tmpdir(), 'knbun-evaluation-')))
    sessionsDir = join(root, 'sessions')
    evaluations = 0
    announced = 0
    actFailures = []
    decide = () => prose('none')
    evaluate = () => [init(), resultMessage({ result: 'Done' })]
    await db.insert(users).values([ana, mia].map(u => ({ ...u, passwordHash: 'x', emailVerifiedAt: new Date() })))
    build()
    workspaceId = (await (await callApi(app, 'POST', '/api/workspaces', { as: ana, body: { name: 'Acme' } })).json()).workspace.id
    await db.insert(workspaceMembers).values({ workspaceId, userId: mia.id, role: 'member' })
    agentId = (await (await api('POST', '/agents', { name: 'Scout' })).json()).agent.id
    projectId = (await (await api('POST', '/projects', { name: 'Launch', description: 'Ship the board' })).json()).id
    await saveSettings()
  })
  afterEach(async () => {
    expect(actFailures).toEqual([])
    await app.dispose()
    rmSync(root, { recursive: true, force: true })
  })

  // -------------------------------------------------------------------------------------------
  describe('starting', () => {
    it('starts a session in the background after a capture: kind, target, creator, fixed prompt, no checkout, the tool list', async () => {
      evaluate = () => ({ messages: [init()], hang: true })
      const captured = await capture()
      expect(captured.state).toBe('new')
      await until(() => evaluationCalls().length === 1)

      const [session] = await sessionsOf(captured.id)
      expect(session).toMatchObject({ kind: 'evaluation', tool: 'knbun', targetKind: 'idea', targetIdeaId: captured.id, targetLabel: 'Try htmx for the board', createdBy: 'mia', projectId: null, agentId })
      expect(await activities(session!.id)).toEqual([{ kind: 'prompt', body: EVALUATION_PROMPT, authorId: 'mia' }])
      expect(EVALUATION_PROMPT).toBe('Evaluate the idea in your briefing.')
      const [options] = evaluationCalls()
      expect(options!.prompt).toBe('Evaluate the idea in your briefing.')
      // No checkout: M3's per-session directory, so no Read, Grep or Glob.
      expect(options!.cwd).toBe(join(sessionsDir, session!.id))
      expect(options!.tools).toEqual(['WebFetch', 'WebSearch'])
      expect(options!.allowedTools).toEqual(['WebFetch', 'WebSearch', ...EVALUATION_SESSION_TOOLS.map(name => `mcp__knbun__${name}`)])
      expect(options!.allowedTools).toContain('mcp__knbun__submit_proposals')
      expect(options!.allowedTools).not.toContain('mcp__knbun__capture_idea')
      // The note reaches the agent only inside the fenced briefing.
      expect(options!.prompt).not.toContain('htmx')
      expect(options!.systemPrompt).toContain('<untrusted-data source="idea note">')
      expect(options!.systemPrompt).toContain('Try htmx for the board')
      expect(options!.systemPrompt).toContain('https://example.com/htmx')
      expect(options!.systemPrompt).toContain(`(project id: ${projectId}, Planned)`)
      expect(options!.systemPrompt).toContain('search_ideas')
      expect(options!.systemPrompt).toContain('evaluating an idea')
      expect(options!.systemPrompt).toContain('no checkout')
      const row = await idea(captured.id)
      expect(row).toMatchObject({ state: 'evaluating', round: 1, evaluationNote: null, retryAt: null })
    })

    it('stores retry_at 2 minutes ahead with the capture, so the retry job only picks up a lost start', async () => {
      // The start's claim clears it at once, so a trigger records what the capture stored.
      await db.run(sql`CREATE TABLE stored_retry (retry_at INTEGER)`)
      await db.run(sql`CREATE TRIGGER stored_retry_ai AFTER INSERT ON ideas BEGIN INSERT INTO stored_retry VALUES (NEW.retry_at); END`)
      const captured = await capture('Another idea')
      await idle()
      expect(RETRY_AFTER_START_MS).toBe(2 * 60_000)
      const [stored] = await db.all<{ retry_at: number }>(sql`SELECT retry_at FROM stored_retry`)
      expect(near(stored!.retry_at, Date.now() + RETRY_AFTER_START_MS)).toBe(true)
      expect(await idea(captured.id)).toMatchObject({ round: 1, retryAt: null })
    })

    it('has the retry job start only new ideas whose retry_at has passed, with no creator and no prompt author', async () => {
      evaluate = () => ({ messages: [init()], hang: true })
      const future = await store('new', { retryAt: Date.now() + 120_000 })
      const never = await store('new', { retryAt: null })
      const wrongState = await store('evaluating', { retryAt: Date.now() - 1000 })
      const archived = await store('archived', { retryAt: Date.now() - 1000 })
      await run(retryEvaluations())
      expect(await db.select().from(agentSessions)).toEqual([])

      // The capture's own background start was lost: its retry_at passes.
      const lost = await store('new', { retryAt: Date.now() - 1000 })
      await db.update(ideas).set({ retryAt: Date.now() - 1 }).where(eq(ideas.id, future))
      await run(retryEvaluations())
      await until(() => evaluationCalls().length === 2)
      for (const id of [lost, future]) {
        const [session] = await sessionsOf(id)
        expect(session, id).toMatchObject({ kind: 'evaluation', createdBy: null })
        expect(await activities(session!.id)).toEqual([{ kind: 'prompt', body: EVALUATION_PROMPT, authorId: null }])
        expect(await idea(id)).toMatchObject({ state: 'evaluating', round: 1, retryAt: null })
      }
      for (const id of [never, wrongState, archived]) expect(await sessionsOf(id)).toEqual([])
      expect((await idea(never)).state).toBe('new')
    })

    it('runs the retry job from the default jobs: at startup', async () => {
      evaluate = () => ({ messages: [init()], hang: true })
      const lost = await store('new', { retryAt: Date.now() - 1000 })
      app.startJobs()
      await until(async () => (await sessionsOf(lost)).length === 1)
    })

    it('creates one session when two starts race for the same idea', async () => {
      evaluate = () => ({ messages: [init()], hang: true })
      const id = await store()
      const results = await run(Effect.all([startEvaluation(id, 'ana'), startEvaluation(id, 'ana')], { concurrency: 'unbounded' }))
      expect([...results].sort()).toEqual(['skipped', 'started'])
      expect(await sessionsOf(id)).toHaveLength(1)
      expect((await idea(id)).round).toBe(1)
    })

    it('refuses a second open evaluation session for an idea: 409 EvaluationRunning', async () => {
      const id = await store()
      await storeSession(id, 'pending')
      const response = await api('POST', `/ideas/${id}/evaluate`)
      expect(response.status).toBe(409)
      expect((await response.json()).data.reason).toBe('EvaluationRunning')
      expect(await db.select().from(agentRuns)).toEqual([])
      expect((await idea(id)).state).toBe('new')
      // A final one is no obstacle.
      const ended = await store()
      await storeSession(ended, 'error')
      expect((await api('POST', `/ideas/${ended}/evaluate`)).status).toBe(200)
    })

    it('evaluates now for owners and admins when the idea is new, else 409; the start follows in the background', async () => {
      evaluate = () => ({ messages: [init()], hang: true })
      const id = await store()
      expect((await api('POST', `/ideas/${id}/evaluate`, undefined, mia)).status).toBe(403)
      const response = await api('POST', `/ideas/${id}/evaluate`)
      expect(response.status).toBe(200)
      expect(await response.json()).toMatchObject({ id })
      await until(() => evaluationCalls().length === 1)
      const [session] = await sessionsOf(id)
      expect(session).toMatchObject({ createdBy: 'ana' })
      expect(await activities(session!.id)).toEqual([{ kind: 'prompt', body: EVALUATION_PROMPT, authorId: 'ana' }])
      expect((await api('POST', `/ideas/${id}/evaluate`)).status).toBe(409)
      expect((await api('POST', `/ideas/${await store('proposed')}/evaluate`)).status).toBe(409)
    })

    it('reopens a resolved or archived idea, applying reopened then starting, and the round goes up by one', async () => {
      evaluate = () => ({ messages: [init()], hang: true })
      const resolved = await store('resolved', { round: 1 })
      const archived = await store('archived', { round: 3, archivedReason: 'All proposals rejected' })
      expect((await api('POST', `/ideas/${resolved}/reopen`, undefined, mia)).status).toBe(403)
      expect((await api('POST', `/ideas/${await store('new')}/reopen`)).status).toBe(409)
      expect((await api('POST', `/ideas/${await store('proposed')}/reopen`)).status).toBe(409)
      for (const id of [resolved, archived]) {
        const response = await api('POST', `/ideas/${id}/reopen`)
        expect(response.status, id).toBe(200)
      }
      await until(() => evaluationCalls().length === 2)
      expect(await idea(resolved)).toMatchObject({ state: 'evaluating', round: 2 })
      expect(await idea(archived)).toMatchObject({ state: 'evaluating', round: 4, archivedReason: null })
      expect((await sessionsOf(archived))[0]).toMatchObject({ createdBy: 'ana' })
    })
  })

  // -------------------------------------------------------------------------------------------
  describe('candidate projects', () => {
    const briefed = (options: RuntimeOptions) => [...options.systemPrompt!.matchAll(/\(project id: ([^,]+),/g)].map(match => match[1]!)
    const projects = async (count: number, names = 'P') => {
      const ids = [projectId]
      for (let i = ids.length; i < count; i++) ids.push((await (await api('POST', '/projects', { name: `${names}${i}`, description: `About ${names}${i}` })).json()).id)
      return ids
    }
    const startOne = async () => {
      const id = await store()
      await run(startEvaluation(id, 'ana'))
      await until(() => evaluationCalls().length === 1)
      return id
    }

    it('gives all of them to the agent when there are 3 or fewer, leaving out completed and canceled ones, without the model', async () => {
      evaluate = () => ({ messages: [init()], hang: true })
      const ids = await projects(3)
      const done = (await (await api('POST', '/projects', { name: 'Done', status: 'completed' })).json()).id
      const canceled = (await (await api('POST', '/projects', { name: 'Gone', status: 'canceled' })).json()).id
      await startOne()
      expect(briefed(evaluationCalls()[0]!).sort()).toEqual([...ids].sort())
      expect(briefed(evaluationCalls()[0]!)).not.toContain(done)
      expect(briefed(evaluationCalls()[0]!)).not.toContain(canceled)
      expect(runtime.calls.some(call => call.model === 'haiku')).toBe(false)
    })

    it('has the decision model choose 3 over their names and descriptions when there are more', async () => {
      evaluate = () => ({ messages: [init()], hang: true })
      const ids = await projects(5)
      decide = () => prose(JSON.stringify([ids[1], ids[4]]))
      await startOne()
      const [call] = runtime.calls.filter(c => c.model === 'haiku')
      expect(call).toMatchObject({ model: 'haiku', tools: [], maxTurns: 1 })
      expect(call!.prompt).toContain('About P2')
      expect(call!.prompt).toContain('Stored idea')
      expect(briefed(evaluationCalls()[0]!).sort()).toEqual([ids[1], ids[4]].sort())
      // The model's call counts toward the budget, as a run with no session.
      expect((await db.select().from(agentRuns)).filter(r => r.sessionId === null)).toHaveLength(1)
    })

    it('falls back to the 8 most recently updated when the model abstains', async () => {
      evaluate = () => ({ messages: [init()], hang: true })
      const ids = await projects(10)
      decide = () => prose('I would pick Launch')
      await startOne()
      expect(briefed(evaluationCalls()[0]!)).toHaveLength(8)
      expect(new Set(briefed(evaluationCalls()[0]!)).size).toBe(8)
      expect(ids).toHaveLength(10)
    })

    it('always includes the forced project, and keeps it while the evaluation runs (cleared when proposals are in)', async () => {
      evaluate = () => ({ messages: [init()], hang: true })
      const ids = await projects(10)
      decide = () => prose('no idea')
      const forced = ids[0]!
      // Make the forced one the least recently updated.
      const id = await store('new', { forcedProjectId: forced })
      await run(startEvaluation(id, 'ana'))
      await until(() => evaluationCalls().length === 1)
      expect(briefed(evaluationCalls()[0]!)).toContain(forced)
      expect(briefed(evaluationCalls()[0]!)).toHaveLength(8)
      expect((await idea(id)).forcedProjectId).toBe(forced)
    })

    it('never reports a failure clearing the forced project as startFailed: the idea stays evaluating with its running session (R4-005)', async () => {
      evaluate = () => ({ messages: [init()], hang: true })
      const id = await store('new', { forcedProjectId: projectId })
      await db.run(sql`CREATE TRIGGER no_clear BEFORE UPDATE OF forced_project_id ON ideas BEGIN SELECT RAISE(ABORT, 'disk on fire'); END`)

      expect(await run(startEvaluation(id, 'ana'))).toBe('started')
      await until(() => evaluationCalls().length === 1)

      expect(await idea(id)).toMatchObject({ state: 'evaluating', evaluationNote: null })
      const sessions = await sessionsOf(id)
      expect(sessions).toHaveLength(1)
      expect(sessions[0]!.state).not.toBe('error')
    })

    it('keeps the forced project while a start is refused, for the retry', async () => {
      await saveSettings({ agentId: null })
      const id = await store('new', { forcedProjectId: projectId })
      await run(startEvaluation(id, null))
      expect(await idea(id)).toMatchObject({ state: 'new', forcedProjectId: projectId })
    })
  })

  // -------------------------------------------------------------------------------------------
  describe('what the agent may write', () => {
    it('refuses create_doc for a guidance document and for a project document, and accepts a workspace research document', async () => {
      const outcomes: [string, boolean][] = []
      evaluate = acting(async (mcp) => {
        for (const [name, args] of [
          ['guidance', { title: 'G', body: 'b', kind: 'guidance' }],
          ['project research', { title: 'R', body: 'b', kind: 'research', project: 'Launch' }],
          ['project spec', { title: 'S', body: 'b', kind: 'spec', project: 'Launch' }],
          ['workspace spec', { title: 'S', body: 'b', kind: 'spec' }],
          ['workspace research', { title: 'R', body: 'b', kind: 'research' }]
        ] as const) {
          outcomes.push([name, (await mcp.call('create_doc', args)).isError])
        }
        expect((await mcp.call('update_doc', { id: crypto.randomUUID(), body: 'x' })).isError).toBe(true)
        expect((await mcp.call('capture_idea', { note: 'Spawn more runs' })).isError).toBe(true)
      })
      await capture()
      await idle()
      expect(outcomes).toEqual([
        ['guidance', true], ['project research', true], ['project spec', true], ['workspace spec', true], ['workspace research', false]
      ])
      // capture_idea from inside the session stored nothing.
      expect(await db.select().from(ideas)).toHaveLength(1)
    })
  })

  // -------------------------------------------------------------------------------------------
  describe('the lifecycle through the hooks', () => {
    it('startFailed AgentBusy: back to new, waiting for a slot, retry in 10 minutes, no session', async () => {
      const slots = await app.runtime.runPromise(Effect.map(Effect.service(AgentSlots), s => [s.take(workspaceId, 2)!, s.take(workspaceId, 2)!]))
      const captured = await capture()
      await idle()
      expect(await idea(captured.id)).toMatchObject({ state: 'new', round: 1, evaluationNote: 'Waiting for a free agent slot' })
      expect(near((await idea(captured.id)).retryAt, Date.now() + RETRY_AFTER_FAILURE_MS)).toBe(true)
      expect(await sessionsOf(captured.id)).toEqual([])
      for (const release of slots) release()
      // The retry job's next tick, once due, starts it.
      await db.update(ideas).set({ retryAt: Date.now() - 1 }).where(eq(ideas.id, captured.id))
      await run(retryEvaluations())
      await idle()
      expect((await sessionsOf(captured.id)).length).toBe(1)
    })

    it('startFailed AgentBudgetReached: retries after the next UTC midnight', async () => {
      await db.insert(agentRuns).values({ id: 'spent', sessionId: null, workspaceId, startedAt: Date.now(), endedAt: Date.now(), endReason: 'success', costUsd: 5, turns: 1, durationMs: 1 })
      const captured = await capture()
      await idle()
      expect(await idea(captured.id)).toMatchObject({ state: 'new', evaluationNote: 'Daily agent budget reached; tries again after midnight UTC', retryAt: utcDayStart(Date.now()) + DAY })
    })

    it('startFailed AgentNotConfigured: the agent is not set up, no automatic retry', async () => {
      await saveSettings({ agentId: null })
      const captured = await capture()
      await idle()
      expect(await idea(captured.id)).toMatchObject({ state: 'new', evaluationNote: 'The built-in agent is not set up', retryAt: null })
    })

    it('startFailed AgentSecretMissing: the same, in apiKey mode without a server secret', async () => {
      await app.dispose()
      build({ secret: '' })
      await saveSettings({ auth: 'apiKey', apiKeyCiphertext: 'x', apiKeyHint: 'x' })
      const captured = await capture()
      await idle()
      expect(await idea(captured.id)).toMatchObject({ state: 'new', evaluationNote: 'The built-in agent is not set up', retryAt: null })
    })

    it('startFailed other: could not start, with the reason, retry in 10 minutes', async () => {
      // The acting agent is no longer a member, so no candidates can be listed.
      expect((await api('DELETE', `/agents/${agentId}`)).status).toBe(204)
      const captured = await capture()
      await idle()
      expect(await idea(captured.id)).toMatchObject({ state: 'new', evaluationNote: 'Evaluation could not start: Workspace not found' })
      expect(near((await idea(captured.id)).retryAt, Date.now() + RETRY_AFTER_FAILURE_MS)).toBe(true)
    })

    it('startFailed other, after the session exists: the session ends as error', async () => {
      const captured = await capture('Needs a session')
      await idle()
      await db.update(ideas).set({ state: 'new', retryAt: null }).where(eq(ideas.id, captured.id))
      await db.delete(agentSessions)
      await db.run('ALTER TABLE agent_session_activities RENAME TO activities_moved')
      await run(startEvaluation(captured.id, 'ana'))
      await db.run('ALTER TABLE activities_moved RENAME TO agent_session_activities')
      const [session] = await sessionsOf(captured.id)
      expect(session).toMatchObject({ state: 'error', summary: 'knbun could not start this session' })
      expect(await idea(captured.id)).toMatchObject({ state: 'new', evaluationNote: 'Evaluation could not start: an unexpected error' })
    })

    it('asks a question, shows it, takes the answer with resume, and goes on to submit', async () => {
      evaluate = (options, index) => index === 0
        ? acting(async mcp => void await mcp.call('post_session_activity', { kind: 'elicitation', body: 'Which board do you mean?' }))(options)
        : submitting()(options)
      const captured = await capture()
      await idle()
      const [session] = await sessionsOf(captured.id)
      expect(session).toMatchObject({ state: 'awaitingInput', runningSince: null })
      expect(await idea(captured.id)).toMatchObject({ state: 'evaluating', evaluationNote: null })
      const detail = await (await api('GET', `/ideas/${captured.id}`)).json()
      expect(detail.evaluation).toMatchObject({ sessionId: session!.id, state: 'awaitingInput', question: 'Which board do you mean?' })

      expect((await api('POST', `/ideas/${captured.id}/answer`, { body: 'The kanban board' }, mia)).status).toBe(403)
      expect((await api('POST', `/ideas/${await store('evaluating')}/answer`, { body: 'x' })).status).toBe(409)
      const answered = await api('POST', `/ideas/${captured.id}/answer`, { body: 'The kanban board' })
      expect(answered.status).toBe(200)
      await idle()
      const [, second] = evaluationCalls()
      expect(second).toMatchObject({ prompt: 'The kanban board', resume: 'sdk-1' })
      expect(await idea(captured.id)).toMatchObject({ state: 'proposed', answer: 'Yes: htmx fits the board.' })
      expect((await sessionsOf(captured.id))).toHaveLength(1)
      // Nothing is waiting for an answer any more.
      const refused = await api('POST', `/ideas/${captured.id}/answer`, { body: 'Again' })
      expect(refused.status).toBe(409)
      expect((await refused.json()).data.reason).toBe('NotAwaitingAnswer')
    })

    it('continues from the session\'s activities when the evaluation\'s transcript is gone, as a chat does', async () => {
      evaluate = (options, index) => index === 0
        ? acting(async mcp => void await mcp.call('post_session_activity', { kind: 'elicitation', body: 'Which board do you mean?' }))(options)
        : index === 1
          ? [resultMessage({ subtype: 'error_during_execution', result: undefined, errors: ['No conversation found with session ID: sdk-1'] })]
          : submitting()(options)
      const captured = await capture()
      await idle()
      expect((await api('POST', `/ideas/${captured.id}/answer`, { body: 'The kanban board' })).status).toBe(200)
      await idle()
      const [, resumed, fresh] = evaluationCalls()
      expect(resumed!.resume).toBe('sdk-1')
      expect(fresh!.resume).toBeUndefined()
      expect(fresh!.prompt).toContain('Your earlier conversation in this session is no longer available')
      expect(fresh!.prompt).toContain('The kanban board')
      expect(await idea(captured.id)).toMatchObject({ state: 'proposed' })
    })

    it('keeps the proposals and the open session when the run that submitted ends at the turn limit', async () => {
      evaluate = submitting([init(), resultMessage({ subtype: 'error_max_turns', result: undefined })])
      const captured = await capture()
      await idle()
      const [session] = await sessionsOf(captured.id)
      expect(await idea(captured.id)).toMatchObject({ state: 'proposed', evaluationNote: null })
      expect(session).toMatchObject({ state: 'active', runningSince: null })
      expect((await activities(session!.id)).map(a => a.body)).toContain('Stopped at the turn limit (30 turns)')
      expect(await db.select().from(ideaProposals).where(eq(ideaProposals.ideaId, captured.id))).toHaveLength(1)
    })

    it('goes back to new, with no retry, when a run ends without proposals or a question', async () => {
      const captured = await capture()
      await idle()
      expect(await idea(captured.id)).toMatchObject({ state: 'new', evaluationNote: 'Evaluation ended without proposals', retryAt: null })
      expect((await sessionsOf(captured.id))[0]).toMatchObject({ state: 'error' })
    })

    it('goes back to new with the plain reason when a run errors: the turn cap and a runtime failure', async () => {
      evaluate = () => [init(), resultMessage({ subtype: 'error_max_turns', result: undefined })]
      const capped = await capture()
      await idle()
      expect(await idea(capped.id)).toMatchObject({ state: 'new', evaluationNote: 'Stopped at the turn limit (30 turns)', retryAt: null })
      expect((await sessionsOf(capped.id))[0]).toMatchObject({ state: 'error' })
      evaluate = () => ({ fail: 'spawn failed' })
      const failed = await capture('Another')
      await idle()
      expect(await idea(failed.id)).toMatchObject({ state: 'new', evaluationNote: 'The agent runtime failed: spawn failed', retryAt: null })
    })

    it('goes back to new, timed out, when the run passes its timeout', async () => {
      await app.dispose()
      build({ minuteMs: 5 })
      evaluate = () => ({ messages: [init()], hang: true })
      const captured = await capture()
      await idle()
      expect(await idea(captured.id)).toMatchObject({ state: 'new', evaluationNote: 'Evaluation timed out', retryAt: null })
      expect((await sessionsOf(captured.id))[0]).toMatchObject({ state: 'error' })
    })

    it('records one note and no second event when a running evaluation is stopped', async () => {
      evaluate = () => ({ messages: [init()], hang: true })
      const captured = await capture()
      await until(() => evaluationCalls().length === 1)
      const [session] = await sessionsOf(captured.id)
      const before = announced
      expect((await api('POST', `/sessions/${session!.id}/stop`)).status).toBe(200)
      await idle()
      // One report of the run's end: the idea announced once.
      expect(announced - before).toBe(1)
      expect(await idea(captured.id)).toMatchObject({ state: 'new', evaluationNote: 'Evaluation stopped by Ana', retryAt: null })
      expect((await sessionsOf(captured.id))[0]).toMatchObject({ state: 'error', runningSince: null })
      expect((await activities(session!.id)).filter(a => a.body === 'Stopped by Ana')).toHaveLength(1)
      // Nothing happens a second time.
      await run(retryEvaluations())
      expect(announced - before).toBe(1)
      await run(retryEvaluations())
      expect(await sessionsOf(captured.id)).toHaveLength(1)
    })

    it('records one note when a running evaluation is revoked', async () => {
      evaluate = () => ({ messages: [init()], hang: true })
      const captured = await capture()
      await until(() => evaluationCalls().length === 1)
      const [session] = await sessionsOf(captured.id)
      expect((await api('POST', `/sessions/${session!.id}/revoke`)).status).toBe(204)
      await idle()
      expect(await idea(captured.id)).toMatchObject({ state: 'new', evaluationNote: 'Evaluation stopped by Ana', retryAt: null })
      expect((await sessionsOf(captured.id))[0]).toMatchObject({ state: 'error', summary: 'Revoked by Ana' })
    })

    it('reports a revoke of an awaitingInput session with no run, through onRevokedIdle', async () => {
      evaluate = acting(async mcp => void await mcp.call('post_session_activity', { kind: 'elicitation', body: 'Which one?' }))
      const captured = await capture()
      await idle()
      const [session] = await sessionsOf(captured.id)
      expect(session!.state).toBe('awaitingInput')
      expect((await api('POST', `/sessions/${session!.id}/revoke`)).status).toBe(204)
      expect(await idea(captured.id)).toMatchObject({ state: 'new', evaluationNote: 'Evaluation stopped by Ana', retryAt: null })
      expect((await sessionsOf(captured.id))[0]).toMatchObject({ state: 'error', summary: 'Revoked by Ana' })
    })

    it('keeps the idea proposed and decidable when its session is revoked', async () => {
      evaluate = submitting()
      const captured = await capture()
      await idle()
      const [session] = await sessionsOf(captured.id)
      expect(await idea(captured.id)).toMatchObject({ state: 'proposed' })
      expect((await api('POST', `/sessions/${session!.id}/revoke`)).status).toBe(204)
      expect(await idea(captured.id)).toMatchObject({ state: 'proposed', evaluationNote: null })
      expect((await sessionsOf(captured.id))[0]).toMatchObject({ state: 'error', summary: 'Revoked by Ana' })
      expect(await db.select().from(ideaProposals).where(eq(ideaProposals.ideaId, captured.id))).toHaveLength(1)
    })

    it('ends an interrupted run at restart, then lets the retry start a new session', async () => {
      evaluate = () => ({ messages: [init()], hang: true })
      const captured = await capture()
      await until(() => evaluationCalls().length === 1)
      await app.dispose()
      // Another process starts over the same database.
      build()
      evaluate = () => ({ messages: [init()], hang: true })
      await run(reconcileRuns(Date.now() + 1))
      const [first] = await sessionsOf(captured.id)
      expect(first).toMatchObject({ state: 'error', runningSince: null })
      expect(await idea(captured.id)).toMatchObject({ state: 'new', evaluationNote: 'Evaluation interrupted by a restart' })
      expect(near((await idea(captured.id)).retryAt, Date.now())).toBe(true)
      expect(await db.select().from(apiTokens).where(and(eq(apiTokens.sessionId, first!.id), isNull(apiTokens.revokedAt)))).toEqual([])

      await run(retryEvaluations())
      await until(() => evaluationCalls().length === 1)
      expect(await sessionsOf(captured.id)).toHaveLength(2)
      expect(await idea(captured.id)).toMatchObject({ state: 'evaluating', round: 2 })
    })

    it('keeps a proposed idea and its open session through a restart', async () => {
      const id = await store('proposed', { round: 1 })
      const session = await storeSession(id, 'active', Date.now() - 10_000)
      await run(reconcileRuns(Date.now() + 1))
      expect(await idea(id)).toMatchObject({ state: 'proposed' })
      expect((await db.select().from(agentSessions).where(eq(agentSessions.id, session)))[0]).toMatchObject({ state: 'active', runningSince: null })
      expect((await activities(session)).at(-1)).toMatchObject({ kind: 'error', body: 'knbun restarted during the run' })
    })

    it('sweeps an idea evaluating for over 5 minutes whose sessions are idle: an active one and a pending one with no run', async () => {
      const id = await store('evaluating', { round: 1 })
      await db.update(ideas).set({ updatedAt: new Date(Date.now() - 7 * 60_000) }).where(eq(ideas.id, id))
      const active = await storeSession(id, 'active')
      const pending = await storeSession(id, 'pending')
      await run(retryEvaluations())
      for (const sessionId of [active, pending]) {
        expect((await db.select().from(agentSessions).where(eq(agentSessions.id, sessionId)))[0], sessionId).toMatchObject({ state: 'error', outcome: 'failed' })
      }
      expect(await idea(id)).toMatchObject({ state: 'new', evaluationNote: 'Evaluation interrupted' })
      expect(near((await idea(id)).retryAt, Date.now() + RETRY_AFTER_FAILURE_MS)).toBe(true)
    })

    it('does not sweep an idea that is fresh, has a running run, or is awaiting an answer', async () => {
      const fresh = await store('evaluating')
      await storeSession(fresh, 'active')
      const running = await store('evaluating')
      await storeSession(running, 'active', Date.now())
      const waiting = await store('evaluating')
      await storeSession(waiting, 'awaitingInput')
      for (const id of [running, waiting]) await db.update(ideas).set({ updatedAt: new Date(Date.now() - 7 * 60_000) }).where(eq(ideas.id, id))
      await run(retryEvaluations())
      for (const id of [fresh, running, waiting]) expect((await idea(id)).state, id).toBe('evaluating')
    })

    it('sweeps an idea evaluating with no session at all (a start lost after the claim)', async () => {
      const id = await store('evaluating', { round: 1 })
      await db.update(ideas).set({ updatedAt: new Date(Date.now() - 7 * 60_000) }).where(eq(ideas.id, id))
      await run(retryEvaluations())
      expect(await idea(id)).toMatchObject({ state: 'new', evaluationNote: 'Evaluation interrupted' })
    })

    it('completes the open session when the idea is resolved or archived, and leaves a final one alone', async () => {
      const id = await store('proposed', { round: 1 })
      const open = await storeSession(id, 'active')
      const done = await storeSession(id, 'error')
      await db.update(agentSessions).set({ summary: 'Revoked by Ana' }).where(eq(agentSessions.id, done))
      await run(applyEvaluationEvent(id, { type: 'ideaClosed' }, { id: open }))
      await run(applyEvaluationEvent(id, { type: 'ideaClosed' }, { id: done }))
      expect((await db.select().from(agentSessions).where(eq(agentSessions.id, open)))[0]).toMatchObject({ state: 'complete', outcome: 'success' })
      expect((await db.select().from(agentSessions).where(eq(agentSessions.id, done)))[0]).toMatchObject({ state: 'error', summary: 'Revoked by Ana' })
      // The decision's own transition is not this event's business.
      expect((await idea(id)).state).toBe('proposed')
    })

    it('stops a running run before completing the session when its idea is decided', async () => {
      evaluate = () => ({ messages: [init()], hang: true })
      const captured = await capture()
      await until(() => evaluationCalls().length === 1)
      const [session] = await sessionsOf(captured.id)
      // The run submitted (the idea is proposed) and a decision lands while it still runs.
      await db.update(ideas).set({ state: 'proposed' }).where(eq(ideas.id, captured.id))
      await run(applyEvaluationEvent(captured.id, { type: 'ideaClosed' }, { id: session!.id }))
      expect((await db.select().from(agentSessions).where(eq(agentSessions.id, session!.id)))[0]).toMatchObject({ state: 'complete', outcome: 'success', runningSince: null })
      expect((await idea(captured.id)).state).toBe('proposed')
    })

    it('revokes a running evaluation, stopping its run, before deleting its idea', async () => {
      evaluate = () => ({ messages: [init()], hang: true })
      const captured = await capture()
      await until(() => evaluationCalls().length === 1)
      const [session] = await sessionsOf(captured.id)
      expect((await api('DELETE', `/ideas/${captured.id}`, undefined, mia)).status).toBe(204)
      await settledRun(session!.id)
      expect(await db.select().from(ideas).where(eq(ideas.id, captured.id))).toEqual([])
      expect((await db.select().from(agentSessions).where(eq(agentSessions.id, session!.id)))[0]).toMatchObject({ state: 'error', summary: 'Revoked by Mia', runningSince: null, targetIdeaId: null })
      expect(await db.select().from(apiTokens).where(and(eq(apiTokens.sessionId, session!.id), isNull(apiTokens.revokedAt)))).toEqual([])
    })

    it('keeps the idea when its evaluation cannot be revoked, so no session runs on without it (backlog A3)', async () => {
      evaluate = () => ({ messages: [init()], hang: true })
      const captured = await capture()
      await until(() => evaluationCalls().length === 1)
      const [session] = await sessionsOf(captured.id)
      await db.run(sql`CREATE TRIGGER no_revoke BEFORE UPDATE OF state ON agent_sessions WHEN NEW.state = 'error' BEGIN SELECT RAISE(ABORT, 'disk on fire'); END`)

      const refused = await api('DELETE', `/ideas/${captured.id}`, undefined, mia)

      expect(refused.status).toBeGreaterThanOrEqual(400)
      expect(await db.select().from(ideas).where(eq(ideas.id, captured.id))).toHaveLength(1)
      await db.run(sql`DROP TRIGGER no_revoke`)
      expect((await api('DELETE', `/ideas/${captured.id}`, undefined, mia)).status).toBe(204)
      await settledRun(session!.id)
      expect(await db.select().from(ideas).where(eq(ideas.id, captured.id))).toEqual([])
    })

    it('keeps the idea when revoking loses every race (a typed failure, not only a defect), and the session runs on (backlog A3)', async () => {
      evaluate = () => ({ messages: [init()], hang: true })
      const captured = await capture()
      await until(() => evaluationCalls().length === 1)
      const [session] = await sessionsOf(captured.id)

      // Every revoke finds the session moved on: `applyEvent` gives up with a Conflict.
      const result = await run(Effect.gen(function* () {
        const sessions = yield* AgentSessions
        const moving = new Proxy(sessions, {
          get: (target, method) => method === 'transition' ? () => Effect.succeed(false) : target[method as keyof typeof target]
        })
        return yield* Effect.result(deleteIdea(mia.id, 'acme', captured.id).pipe(Effect.provideService(AgentSessions, moving)))
      })) as { _tag: string }

      expect(result._tag).toBe('Failure')
      expect(await db.select().from(ideas).where(eq(ideas.id, captured.id))).toHaveLength(1)
      expect((await db.select().from(agentSessions).where(eq(agentSessions.id, session!.id)))[0]!.state).not.toBe('error')
      expect((await api('DELETE', `/ideas/${captured.id}`, undefined, mia)).status).toBe(204)
      await settledRun(session!.id)
    })
  })
})
