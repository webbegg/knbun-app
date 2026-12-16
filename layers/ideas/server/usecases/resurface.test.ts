import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Effect } from 'effect'
import { and, eq, sql } from 'drizzle-orm'
import { createTestDb } from '#layers/core/server/db/testing'
import type { Db } from '#layers/core/server/db/client'
import { callApi, makeTestApp } from '#layers/core/server/testing'
import { createEventBus } from '#layers/core/server/realtime/bus'
import type { App } from '#layers/core/server/app'
import { liveUpdatesOn } from '#layers/core/server/realtime/live-updates'
import type { User } from '#layers/auth/shared/session'
import { users } from '#layers/auth/server/db/schema'
import { workspaceMembers } from '#layers/workspace/server/db/schema'
import { agentRuns, agentSessions } from '#layers/agents/server/db/schema'
import type { AgentSettingsRecord } from '#layers/agents/server/domain/ports'
import { createAgentSettingsRepository } from '#layers/agents/server/infrastructure/agent-settings-repository'
import { AgentSlots } from '#layers/agents/server/agent/slots'
import { RunRegistry } from '#layers/agents/server/agent/run-registry'
import { resultMessage, scriptedRuntime } from '#layers/agents/server/agent/runtime-testing'
import type { RunScript, ScriptedRuntime } from '#layers/agents/server/agent/runtime-testing'
import type { RuntimeMessage, RuntimeOptions } from '#layers/agents/server/agent/runtime'
import { defaultAgentSettings } from '#layers/agents/server/usecases/agent-settings'
import { ideaResurfacings, ideaSuggestions, ideas } from '../db/schema'
import { createIdeaRepository } from '../infrastructure/idea-repository'
import { IdeaWork } from '../infrastructure/idea-work'
import { RETRY_AFTER_START_MS } from '../../shared/evaluation-outcome'
import { retryEvaluations } from './evaluation'
import { reopenSuggestedIdea, resurface } from './resurface'
import { ideaBriefing } from './idea-briefing'
import { applyEvaluationEvent } from './evaluation-lifecycle'

// Resurfacing (M4 S11) through the whole app: a project created or a spec updated asks the
// decision model, in the background, which archived ideas relate to it; the project page's
// suggestions can be reopened (S4's path, with the project forced as a candidate) or dismissed.

const ana: User = { id: 'ana', email: 'ana@example.com', name: 'Ana' }
const mia: User = { id: 'mia', email: 'mia@example.com', name: 'Mia' }
const eve: User = { id: 'eve', email: 'eve@example.com', name: 'Eve' }
const SECRET = 'an-agent-secret-that-is-long-enough-0123'
const NOW = Date.UTC(2026, 11, 14, 12)
const HOUR = 60 * 60 * 1000

const init = (sessionId = 'sdk-1'): RuntimeMessage => ({ type: 'init', sessionId, apiKeySource: 'none' })
const knbun401 = () => new Response('{}', { status: 401, headers: { 'www-authenticate': 'Bearer realm="knbun"' } })
const prose = (text: string): RunScript => [{ type: 'assistant', content: [{ type: 'text', text }] }, resultMessage({ result: text })]

type Suggestion = { ideaId: string, title: string, answer: string | null, archivedReason: string | null, createdAt: number }

describe('resurfacing archived ideas (S11)', () => {
  let db: Db
  let app: App
  let runtime: ScriptedRuntime
  let root: string
  let workspaceId: string
  let agentId: string
  let launchId: string
  /** What the decision model answers. */
  let decide: () => RunScript
  let announced: string[]

  const api = (method: string, path: string, body?: object, as = ana) => callApi(app, method, `/api/workspaces/acme${path}`, { as, body })
  const run = <A, E, R>(effect: Effect.Effect<A, E, R>) => app.runtime.runPromise(effect.pipe(Effect.provide(liveUpdatesOn(null))) as never) as Promise<A>
  const settledRun = (id: string) => app.runtime.runPromise(Effect.flatMap(Effect.service(RunRegistry), registry => registry.settled(id)))
  const saveSettings = (overrides: Partial<AgentSettingsRecord> = {}) =>
    createAgentSettingsRepository(db).save({ ...defaultAgentSettings(workspaceId), agentId, updatedAt: NOW, updatedBy: 'ana', ...overrides })
  const until = async (ready: () => boolean | Promise<boolean>) => {
    for (let i = 0; i < 400 && !(await ready()); i++) await new Promise(resolve => setTimeout(resolve, 5))
    expect(await ready()).toBe(true)
  }
  /** Waits for the background work, then for every run to have recorded its end. */
  const idle = async () => {
    // A hook is forked as its write ends and reaches IdeaWork at once, so what it forked is already counted.
    await app.runtime.runPromise(Effect.flatMap(Effect.service(IdeaWork), work => work.settled()))
    for (const session of await db.select().from(agentSessions)) await settledRun(session.id)
  }
  const decisions = () => runtime.calls.filter(call => call.model === 'haiku')
  const evaluationCalls = () => runtime.calls.filter(call => call.model !== 'haiku')
  const briefed = (options: RuntimeOptions) => [...options.systemPrompt!.matchAll(/\(project id: ([^,]+),/g)].map(match => match[1]!)
  const idea = async (id: string) => (await db.select().from(ideas).where(eq(ideas.id, id)))[0]!
  const stored = async () => (await db.select().from(ideaSuggestions)).map(s => ({ projectId: s.projectId, ideaId: s.ideaId, dismissedAt: s.dismissedAt }))
  const suggestions = async (projectId = launchId, as = ana) => (await (await api('GET', `/projects/${projectId}/idea-suggestions`, undefined, as)).json()) as Suggestion[]
  const reopen = (projectId: string, ideaId: string, as = ana) => api('POST', `/projects/${projectId}/idea-suggestions/${ideaId}/reopen`, undefined, as)
  const dismiss = (projectId: string, ideaId: string, as = ana) => api('POST', `/projects/${projectId}/idea-suggestions/${ideaId}/dismiss`, undefined, as)
  const createProject = async (name: string, description = '') => {
    const response = await api('POST', '/projects', { name, description })
    expect(response.status).toBe(201)
    return (await response.json()) as { id: string }
  }
  const resurfacedAt = (projectId: string, at: number) => db.insert(ideaResurfacings).values({ projectId, at })
    .onConflictDoUpdate({ target: ideaResurfacings.projectId, set: { at } })
  const hourOf = async (projectId: string) => (await db.select().from(ideaResurfacings).where(eq(ideaResurfacings.projectId, projectId)))[0]?.at

  /** An idea stored directly: no background start. `updatedAt` orders the archived ones. */
  async function store(state: 'new' | 'evaluating' | 'proposed' | 'resolved' | 'archived' = 'archived', fields: Partial<typeof ideas.$inferInsert> = {}) {
    const id = crypto.randomUUID()
    const at = Date.now()
    await createIdeaRepository(db).capture({ id, workspaceId, createdBy: 'mia', clientKey: crypto.randomUUID(), title: 'Stored idea', note: 'Stored idea', retryAt: null, at }, [], { max: 1000, since: 0 })
    await db.update(ideas).set({ state, ...fields }).where(eq(ideas.id, id))
    return id
  }
  const suggest = (projectId: string, ideaId: string, fields: Partial<typeof ideaSuggestions.$inferInsert> = {}) =>
    db.insert(ideaSuggestions).values({ projectId, ideaId, createdAt: new Date(), ...fields })

  function build() {
    runtime = scriptedRuntime(options => options.model === 'haiku' ? decide() : { messages: [init()], hang: true })
    const bus = createEventBus<Record<string, unknown>>()
    app = makeTestApp(db, {
      bus: {
        ...bus,
        publish: (topic, event) => {
          if (event.scope === 'ideas') announced.push(String(event.ideaId))
          bus.publish(topic, event)
        }
      },
      agent: {
        secret: SECRET,
        runtime: runtime.layer,
        sessionsDir: join(root, 'sessions'),
        reposDir: join(root, 'repos'),
        env: { PATH: '/usr/bin:/bin', HOME: '/home/knbun', LANG: 'C.UTF-8', TMPDIR: '/tmp' },
        fetch: async () => knbun401(),
        minuteMs: 60_000
      }
    })
  }

  beforeEach(async () => {
    db = await createTestDb()
    root = realpathSync(mkdtempSync(join(tmpdir(), 'knbun-resurface-')))
    announced = []
    decide = () => prose('[]')
    await db.insert(users).values([ana, mia, eve].map(u => ({ ...u, passwordHash: 'x', emailVerifiedAt: new Date() })))
    build()
    workspaceId = (await (await callApi(app, 'POST', '/api/workspaces', { as: ana, body: { name: 'Acme' } })).json()).workspace.id
    await callApi(app, 'POST', '/api/workspaces', { as: eve, body: { name: 'Evil' } })
    await db.insert(workspaceMembers).values({ workspaceId, userId: mia.id, role: 'member' })
    agentId = (await (await api('POST', '/agents', { name: 'Scout' })).json()).agent.id
    await saveSettings()
    launchId = (await createProject('Launch', 'Ship the board')).id
    await idle()
    announced = []
  })
  afterEach(async () => {
    await app.dispose()
    rmSync(root, { recursive: true, force: true })
  })

  // -------------------------------------------------------------------------------------------
  describe('the triggers', () => {
    it('a created project asks the decision model, after the response, to choose up to 3 of the archived ideas and stores the suggestions', async () => {
      const htmx = await store('archived', { title: 'Try htmx' })
      const other = await store('archived', { title: 'Learn Rust' })
      decide = () => prose(JSON.stringify([htmx]))

      const created = await createProject('Board', 'A kanban board for the team')
      await idle()

      const [call] = decisions()
      expect(call).toMatchObject({ model: 'haiku', tools: [], maxTurns: 1 })
      expect(call!.prompt).toContain('Board')
      expect(call!.prompt).toContain('A kanban board for the team')
      expect(call!.prompt).toContain('Try htmx')
      expect(call!.prompt).toContain('at most 3')
      expect(await stored()).toEqual([{ projectId: created.id, ideaId: htmx, dismissedAt: null }])
      expect(await suggestions(created.id)).toEqual([expect.objectContaining({ ideaId: htmx, title: 'Try htmx' })])
      expect(other).toBeDefined()
      // The model's call is a run with no session: it counts toward the daily budget.
      expect((await db.select().from(agentRuns)).filter(r => r.sessionId === null)).toHaveLength(1)
    })

    it('never runs inside the response: a model that does not answer leaves the write answered', async () => {
      await store('archived')
      decide = () => ({ messages: [init()], hang: true })

      const created = await createProject('Board')

      expect(created.id).toBeDefined()
      await until(() => decisions().length === 1)
      expect(await stored()).toEqual([])
    })

    it('an updated spec document of a project asks with the project and the first 4000 characters of the spec', async () => {
      const htmx = await store('archived', { title: 'Try htmx' })
      decide = () => prose(JSON.stringify([htmx]))
      const spec = await (await api('POST', '/docs', { title: 'Spec', kind: 'spec', projectId: launchId, body: 'first draft' })).json()
      await idle()
      // Creating the document is not an update.
      expect(decisions()).toHaveLength(0)

      const response = await api('PATCH', `/docs/${spec.id}`, { body: `${'a'.repeat(4000)}TAIL` })
      expect(response.status).toBe(200)
      await idle()

      const [call] = decisions()
      expect(call!.prompt).toContain('Launch')
      expect(call!.prompt).toContain('Ship the board')
      expect(call!.prompt).toContain('a'.repeat(4000))
      expect(call!.prompt).not.toContain('TAIL')
      expect(await stored()).toEqual([{ projectId: launchId, ideaId: htmx, dismissedAt: null }])
    })

    it('ignores other documents: a note, a workspace-level spec', async () => {
      await store('archived')
      const note = await (await api('POST', '/docs', { title: 'Note', kind: 'note', projectId: launchId, body: 'x' })).json()
      const loose = await (await api('POST', '/docs', { title: 'Loose', kind: 'spec', body: 'x' })).json()

      await api('PATCH', `/docs/${note.id}`, { body: 'y' })
      await api('PATCH', `/docs/${loose.id}`, { body: 'y' })
      await idle()

      expect(decisions()).toHaveLength(0)
    })

    it('asks nothing when no idea is archived, and then does not use up the hour', async () => {
      await store('resolved')
      await store('proposed')
      const spec = await (await api('POST', '/docs', { title: 'Spec', kind: 'spec', projectId: launchId, body: 'v1' })).json()
      await api('PATCH', `/docs/${spec.id}`, { body: 'v2' })
      await idle()
      expect(decisions()).toHaveLength(0)

      await store('archived')
      await api('PATCH', `/docs/${spec.id}`, { body: 'v3' })
      await idle()
      expect(decisions()).toHaveLength(1)
    })

    it('chooses over the 50 most recently archived ideas only', async () => {
      const base = Date.now() - 100 * 60_000
      const archived: string[] = []
      for (let i = 0; i < 52; i++) archived.push(await store('archived', { updatedAt: new Date(base + i * 1000) }))
      const notArchived = await store('proposed', { updatedAt: new Date(base + 99 * 1000) })

      await createProject('Board')
      await idle()

      const [call] = decisions()
      expect(call!.prompt).not.toContain(archived[0]!)
      expect(call!.prompt).not.toContain(archived[1]!)
      for (const id of archived.slice(2)) expect(call!.prompt).toContain(id)
      expect(call!.prompt).not.toContain(notArchived)
    })

    it('runs at most once per project per hour, from either trigger, and again after the hour', async () => {
      const htmx = await store('archived', { title: 'Try htmx' })
      decide = () => prose(JSON.stringify([htmx]))
      const spec = await (await api('POST', '/docs', { title: 'Spec', kind: 'spec', projectId: launchId, body: 'v1' })).json()

      await api('PATCH', `/docs/${spec.id}`, { body: 'v2' })
      await idle()
      expect(decisions()).toHaveLength(1)
      await api('PATCH', `/docs/${spec.id}`, { body: 'v3' })
      await idle()
      expect(decisions()).toHaveLength(1)
      // Another project has its own hour; a project created counts as a trigger of its own.
      await createProject('Board')
      await idle()
      expect(decisions()).toHaveLength(2)

      await resurfacedAt(launchId, Date.now() - HOUR - 1)
      await api('PATCH', `/docs/${spec.id}`, { body: 'v4' })
      await idle()
      expect(decisions()).toHaveLength(3)
    })

    it('stores nothing when the model abstains or fails, and the write is not affected', async () => {
      await store('archived')
      for (const answer of [prose('I would pick the first'), [init(), resultMessage({ subtype: 'error_max_turns' })] as RunScript, prose('["no-such-idea"]')]) {
        decide = () => answer
        const created = await createProject(`Board ${decisions().length}`)
        await idle()
        expect(await suggestions(created.id)).toEqual([])
      }
      expect(decisions()).toHaveLength(3)
      expect(await stored()).toEqual([])
      expect(announced).toEqual([])
    })

    it('keeps the project\'s hour whenever the model ran, and releases it only for the no-cost conditions (R4-003)', async () => {
      await store('archived')
      const answered = async (answer: RunScript) => {
        decide = () => answer
        const created = await createProject(`Board ${crypto.randomUUID()}`)
        await idle()
        return created.id
      }

      // The model ran (it cost something): prose, an unknown id, an empty list, an error result. The hour is used.
      for (const answer of [prose('I would pick the first'), prose('["no-such-idea"]'), prose('[]'), [init(), resultMessage({ subtype: 'error_max_turns' })] as RunScript]) {
        expect(await hourOf(await answered(answer)), 'the model ran').toBeGreaterThan(0)
      }
      // Nothing ran (no cost): the hour is given back.
      await db.insert(agentRuns).values({ id: 'spent', sessionId: null, workspaceId, startedAt: Date.now(), endedAt: Date.now(), endReason: 'success', costUsd: 50, turns: 1, durationMs: 1 })
      expect(await hourOf(await answered(prose('[]'))), 'budget reached').toBeUndefined()
      await db.delete(agentRuns).where(eq(agentRuns.id, 'spent'))
      await saveSettings({ agentId: null })
      expect(await hourOf(await answered(prose('[]'))), 'not configured').toBeUndefined()
      await saveSettings()
      const slots = await app.runtime.runPromise(Effect.service(AgentSlots))
      const held = Array.from({ length: 10 }, () => slots.take(workspaceId, 10)).filter(release => release !== undefined)
      expect(await hourOf(await answered(prose('[]'))), 'no free slot').toBeUndefined()
      for (const release of held) release()
    })

    it('releases the hour when storing the suggestions fails, so the next trigger can try again (R4-003)', async () => {
      const htmx = await store('archived')
      decide = () => prose(JSON.stringify([htmx]))
      await db.run(sql`CREATE TRIGGER no_suggestions BEFORE INSERT ON idea_suggestions BEGIN SELECT RAISE(ABORT, 'busy'); END`)
      const created = await createProject('Board')
      await idle()
      expect(await stored()).toEqual([])
      expect(await hourOf(created.id)).toBeUndefined()

      await db.run(sql`DROP TRIGGER no_suggestions`)
      const spec = await (await api('POST', '/docs', { title: 'Spec', kind: 'spec', projectId: created.id, body: 'v1' })).json()
      await api('PATCH', `/docs/${spec.id}`, { body: 'v2' })
      await idle()
      expect((await stored()).map(s => s.ideaId)).toEqual([htmx])
    })

    it('keeps the project\'s hour across a restart (backlog A7)', async () => {
      await store('archived')
      const spec = await (await api('POST', '/docs', { title: 'Spec', kind: 'spec', projectId: launchId, body: 'v1' })).json()
      await api('PATCH', `/docs/${spec.id}`, { body: 'v2' })
      await idle()
      expect(decisions()).toHaveLength(1)

      await app.dispose()
      build()
      await api('PATCH', `/docs/${spec.id}`, { body: 'v3' })
      await idle()
      expect(decisions()).toHaveLength(0)
    })

    it('claims the stored hour from exactly an hour on, never for a deleted project, and gives back only its own (backlog A7)', async () => {
      const repository = createIdeaRepository(db)
      const at = 10 * HOUR
      expect(await repository.claimResurfacing(launchId, at, HOUR)).toBe(true)
      expect(await repository.claimResurfacing(launchId, at + HOUR - 1, HOUR)).toBe(false)
      expect(await hourOf(launchId)).toBe(at)
      expect(await repository.claimResurfacing(launchId, at + HOUR, HOUR)).toBe(true)
      expect(await hourOf(launchId)).toBe(at + HOUR)
      // A release of an older claim leaves the newer one.
      await repository.releaseResurfacing(launchId, at)
      expect(await hourOf(launchId)).toBe(at + HOUR)
      await repository.releaseResurfacing(launchId, at + HOUR)
      expect(await hourOf(launchId)).toBeUndefined()
      expect(await repository.claimResurfacing(crypto.randomUUID(), at, HOUR)).toBe(false)
    })

    it('a release that fails is logged, never the trigger\'s outcome (backlog A7)', async () => {
      await store('archived')
      await saveSettings({ agentId: null })
      await db.run(sql`CREATE TRIGGER no_release BEFORE DELETE ON idea_resurfacings BEGIN SELECT RAISE(ABORT, 'busy'); END`)
      await expect(run(resurface({ workspaceId, projectId: launchId, name: 'Launch', description: '', spec: '' }))).resolves.toBeUndefined()
      await db.run(sql`DROP TRIGGER no_release`)
    })

    it('claims the hour once when two triggers race, in one process or two (backlog A7)', async () => {
      await store('archived')
      const project = { workspaceId, projectId: launchId, name: 'Launch', description: '', spec: '' }
      const other = makeTestApp(db, { agent: { secret: SECRET, runtime: runtime.layer, sessionsDir: join(root, 'sessions'), reposDir: join(root, 'repos'), env: {}, fetch: async () => knbun401(), minuteMs: 60_000 } })
      try {
        await Promise.all([run(resurface(project)), run(resurface(project)), other.runtime.runPromise(resurface(project).pipe(Effect.provide(liveUpdatesOn(null))) as never)])
      } finally {
        await other.dispose()
      }
      expect(decisions()).toHaveLength(1)
    })

    it('stores nothing when the model picks none, and announces each new suggestion to the open apps', async () => {
      const [a, b] = [await store('archived'), await store('archived')]
      decide = () => prose('[]')
      await createProject('Empty')
      await idle()
      expect(await stored()).toEqual([])
      decide = () => prose(JSON.stringify([a, b]))

      await createProject('Board')
      await idle()

      expect((await stored()).map(s => s.ideaId).sort()).toEqual([a, b].sort())
      expect(announced.sort()).toEqual([a, b].sort())
    })
  })

  // -------------------------------------------------------------------------------------------
  describe('the project page\'s suggestions', () => {
    it('lists the project\'s undismissed suggestions whose idea is still archived, for any member', async () => {
      const shown = await store('archived', { title: 'Try htmx', answer: 'Yes, htmx fits.', archivedReason: 'All proposals rejected' })
      const dismissed = await store('archived')
      const reopened = await store('evaluating')
      const elsewhere = await store('archived')
      const other = (await createProject('Other')).id
      await suggest(launchId, shown)
      await suggest(launchId, dismissed, { dismissedAt: Date.now() })
      await suggest(launchId, reopened)
      await suggest(other, elsewhere)

      expect(await suggestions(launchId, mia)).toEqual([{ ideaId: shown, title: 'Try htmx', answer: 'Yes, htmx fits.', archivedReason: 'All proposals rejected', createdAt: expect.any(Number) }])
      expect(await suggestions(other)).toEqual([expect.objectContaining({ ideaId: elsewhere })])
      expect((await api('GET', `/projects/${launchId}/idea-suggestions`, undefined, eve)).status).toBe(404)
      expect((await api('GET', `/projects/${crypto.randomUUID()}/idea-suggestions`)).status).toBe(404)
    })

    it('dismisses one for owners and admins, announcing it, and a later resurfacing never brings it back', async () => {
      const htmx = await store('archived', { title: 'Try htmx' })
      await suggest(launchId, htmx)
      decide = () => prose(JSON.stringify([htmx]))

      // A member may not hide it for everyone (backlog A6); nothing changes.
      expect((await dismiss(launchId, htmx, mia)).status).toBe(403)
      expect(await suggestions()).toHaveLength(1)
      expect(announced).toEqual([])

      expect((await dismiss(launchId, htmx)).status).toBe(204)

      expect(await suggestions()).toEqual([])
      expect(announced).toEqual([htmx])
      expect(await stored()).toEqual([{ projectId: launchId, ideaId: htmx, dismissedAt: expect.any(Number) }])
      expect((await idea(htmx)).state).toBe('archived')
      await resurfacedAt(launchId, 0)
      const spec = await (await api('POST', '/docs', { title: 'Spec', kind: 'spec', projectId: launchId, body: 'v1' })).json()
      await api('PATCH', `/docs/${spec.id}`, { body: 'v2' })
      await idle()
      expect(decisions()).toHaveLength(1)
      expect(await suggestions()).toEqual([])
      expect(await stored()).toHaveLength(1)
    })

    it('refuses to dismiss what is not suggested for the project, or from outside the workspace', async () => {
      const htmx = await store('archived')
      expect((await dismiss(launchId, htmx)).status).toBe(404)
      await suggest(launchId, htmx)
      expect((await dismiss(launchId, htmx, eve)).status).toBe(404)
      expect((await dismiss(crypto.randomUUID(), htmx)).status).toBe(404)
      expect(await suggestions()).toHaveLength(1)
    })
  })

  // -------------------------------------------------------------------------------------------
  describe('reopening a suggested idea', () => {
    /** Ten projects: `launchId` is the least recently updated, so only the forcing keeps it among the candidates. */
    async function crowd() {
      for (let i = 1; i < 10; i++) await createProject(`P${i}`)
      await db.run(sql`UPDATE projects SET created_at = 1000 WHERE id = ${launchId}`)
      decide = () => prose('no idea')
    }

    it('is for owners and admins, and needs the suggestion', async () => {
      const htmx = await store('archived')
      expect((await reopen(launchId, htmx)).status).toBe(404)
      await suggest(launchId, htmx)
      expect((await reopen(launchId, htmx, mia)).status).toBe(403)
      expect((await reopen(launchId, htmx, eve)).status).toBe(404)
      expect(await idea(htmx)).toMatchObject({ state: 'archived', round: 0 })
    })

    it('applies S4\'s reopen with the project forced as a candidate: evaluating again, the round up, the suggestion settled', async () => {
      await crowd()
      const htmx = await store('archived', { round: 2, archivedReason: 'All proposals rejected' })
      await suggest(launchId, htmx)

      const response = await reopen(launchId, htmx)

      expect(response.status).toBe(200)
      expect(await response.json()).toMatchObject({ id: htmx })
      await until(() => evaluationCalls().length === 1)
      // The forced project stays until proposals are in, so a retry keeps it too.
      expect(await idea(htmx)).toMatchObject({ state: 'evaluating', round: 3, archivedReason: null, forcedProjectId: launchId })
      expect(briefed(evaluationCalls()[0]!)).toHaveLength(8)
      expect(briefed(evaluationCalls()[0]!)).toContain(launchId)
      // It is no longer a suggestion, even if it is archived again later.
      expect(await suggestions()).toEqual([])
      expect(await stored()).toEqual([{ projectId: launchId, ideaId: htmx, dismissedAt: expect.any(Number) }])
      expect(announced).toContain(htmx)
    })

    it('keeps the candidates the evaluation started with, the forced project included, across a restart (backlog A2)', async () => {
      await crowd()
      const htmx = await store('archived')
      await suggest(launchId, htmx)
      expect((await reopen(launchId, htmx)).status).toBe(200)
      await until(() => evaluationCalls().length === 1)
      const started = briefed(evaluationCalls()[0]!)
      expect(started).toContain(launchId)

      // The process restarts: a new app over the same database, nothing kept in memory.
      const before = app
      build()
      await before.dispose()
      const briefing = await run(ideaBriefing(htmx, { agentId, slug: 'acme' })) as string

      expect([...briefing.matchAll(/\(project id: ([^,]+),/g)].map(m => m[1]!).sort()).toEqual([...started].sort())
    })

    it('keeps the forced project for a retry after the evaluation is interrupted, until proposals are in (backlog A2, review)', async () => {
      await crowd()
      const htmx = await store('archived')
      await suggest(launchId, htmx)
      expect((await reopen(launchId, htmx)).status).toBe(200)
      await until(() => evaluationCalls().length === 1)
      const [session] = await db.select().from(agentSessions).where(eq(agentSessions.targetIdeaId, htmx))

      // A restart interrupts the evaluation: the idea goes back to new, and the retry starts again.
      await run(applyEvaluationEvent(htmx, { type: 'restarted', replyTo: null }, { id: session!.id }))
      expect((await idea(htmx)).state).toBe('new')
      await db.update(ideas).set({ retryAt: Date.now() - 1 }).where(eq(ideas.id, htmx))
      await run(retryEvaluations())
      await until(() => evaluationCalls().length === 2)

      expect(briefed(evaluationCalls()[1]!)).toContain(launchId)
    })

    it('leaves the idea new with the note "Reopened for <project>" and the project forced until its start', async () => {
      const htmx = await store('archived')
      await suggest(launchId, htmx)
      const work = await app.runtime.runPromise(Effect.service(IdeaWork))
      // The background start is lost: nothing forked.
      const lost = IdeaWork.of({ ...work, fork: () => Effect.void })

      await run(reopenSuggestedIdea(ana.id, 'acme', launchId, htmx).pipe(Effect.provideService(IdeaWork, lost)))

      expect(await idea(htmx)).toMatchObject({ state: 'new', round: 0, evaluationNote: 'Reopened for Launch', forcedProjectId: launchId })
      const retryAt = (await idea(htmx)).retryAt!
      expect(Math.abs(retryAt - (Date.now() + RETRY_AFTER_START_MS))).toBeLessThan(5000)
    })

    it('keeps the forced project when the start is refused, for the retry', async () => {
      await crowd()
      const htmx = await store('archived')
      await suggest(launchId, htmx)
      const slots = await app.runtime.runPromise(Effect.map(Effect.service(AgentSlots), s => [s.take(workspaceId, 2)!, s.take(workspaceId, 2)!]))

      expect((await reopen(launchId, htmx)).status).toBe(200)
      await idle()

      expect(await idea(htmx)).toMatchObject({ state: 'new', round: 1, evaluationNote: 'Waiting for a free agent slot', forcedProjectId: launchId })
      expect(await db.select().from(agentSessions).where(eq(agentSessions.targetIdeaId, htmx))).toEqual([])
      for (const release of slots) release()
      await db.update(ideas).set({ retryAt: Date.now() - 1 }).where(eq(ideas.id, htmx))
      await run(retryEvaluations())
      await until(() => evaluationCalls().length === 1)
      expect(briefed(evaluationCalls()[0]!)).toContain(launchId)
      expect((await idea(htmx)).forcedProjectId).toBe(launchId)
    })

    it('refuses an idea that is not closed: 409, nothing forced', async () => {
      const proposed = await store('proposed')
      await suggest(launchId, proposed)

      const response = await reopen(launchId, proposed)

      expect(response.status).toBe(409)
      expect(await idea(proposed)).toMatchObject({ state: 'proposed', forcedProjectId: null })
      expect(await db.select().from(ideaSuggestions).where(and(eq(ideaSuggestions.ideaId, proposed), eq(ideaSuggestions.projectId, launchId)))).toEqual([expect.objectContaining({ dismissedAt: null })])
    })
  })
})
