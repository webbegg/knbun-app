import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Effect } from 'effect'
import { createTestDb } from '#layers/core/server/db/testing'
import type { Db } from '#layers/core/server/db/client'
import { callApi, makeTestApp } from '#layers/core/server/testing'
import type { App } from '#layers/core/server/app'
import type { User } from '#layers/auth/shared/session'
import { users } from '#layers/auth/server/db/schema'
import { teamMembers, workspaceMembers } from '#layers/workspace/server/db/schema'
import type { AgentSettingsRecord } from '#layers/agents/server/domain/ports'
import { createAgentSettingsRepository } from '#layers/agents/server/infrastructure/agent-settings-repository'
import { resultMessage, scriptedRuntime } from '#layers/agents/server/agent/runtime-testing'
import type { RunScript, ScriptedRuntime } from '#layers/agents/server/agent/runtime-testing'
import type { RuntimeOptions } from '#layers/agents/server/agent/runtime'
import { defaultAgentSettings } from '#layers/agents/server/usecases/agent-settings'
import { AgentSlots } from '#layers/agents/server/agent/slots'
import { READINESS_FIELDS } from '../../shared/readiness'
import { issueTriageSuggestions } from '../db/schema'
import { ReadinessWork } from '../infrastructure/readiness-work'
import { TRIAGE_PER_HOUR, TRIAGE_QUESTIONS } from './triage'

// Triage suggestions (M5 S6): a new issue gets a suggested project, priority, labels and possible
// duplicates, each with a reason, for fields it does not have; people accept or dismiss each.

const ana: User = { id: 'ana', email: 'ana@example.com', name: 'Ana' }
const mia: User = { id: 'mia', email: 'mia@example.com', name: 'Mia' }
const eve: User = { id: 'eve', email: 'eve@example.com', name: 'Eve' }
const SECRET = 'an-agent-secret-that-is-long-enough-0123'
const NOW = Date.UTC(2026, 11, 15, 12)

const prose = (text: string): RunScript => [{ type: 'assistant', content: [{ type: 'text', text }] }, resultMessage({ result: text })]
const picks = (items: { id: string, reason: string }[]) => prose(JSON.stringify(items))
/** The option id the prompt lists for a label (`id: label`). */
const optionFor = (prompt: string, label: string) => new RegExp(`^([^:\\n]+): ${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'm').exec(prompt)?.[1]

interface Suggestion { id: string, field: string, value: unknown, reason: string, label: string }

describe('triage suggestions (M5 S6)', () => {
  let db: Db
  let app: App
  let runtime: ScriptedRuntime
  let root: string
  let workspaceId: string
  let agentId: string
  let teamKey: string
  let launchId: string
  let bugId: string
  /** What each triage question is answered with; a readiness score is always all 2s. */
  let answers: Partial<Record<keyof typeof TRIAGE_QUESTIONS, (prompt: string) => RunScript>>

  const api = (method: string, path: string, body?: object, as = ana) => callApi(app, method, `/api/workspaces/acme${path}`, { as, body })
  const saveSettings = (overrides: Partial<AgentSettingsRecord> = {}) =>
    createAgentSettingsRepository(db).save({ ...defaultAgentSettings(workspaceId), agentId, updatedAt: NOW, updatedBy: 'ana', ...overrides })
  const idle = () => app.runtime.runPromise(Effect.flatMap(Effect.service(ReadinessWork), work => work.settled()))
  const asked = (field: keyof typeof TRIAGE_QUESTIONS) => runtime.calls.filter(call => call.prompt.startsWith(TRIAGE_QUESTIONS[field]))
  const suggestions = async (key: string, as = ana) => {
    const response = await api('GET', `/issues/${key}/suggestions`, undefined, as)
    return { status: response.status, body: (await response.json()) as Suggestion[] }
  }
  const decide = (key: string, id: string, action: 'accept' | 'dismiss', as = ana) => api('POST', `/issues/${key}/suggestions/${id}/${action}`, undefined, as)
  const issueOf = async (key: string) => (await (await api('GET', `/issues/${key}`)).json()) as { id: string, projectId: string | null, priority: number, labelIds: string[], stateId: string }
  const create = async (title: string, extra: object = {}) => {
    const response = await api('POST', `/teams/${teamKey}/issues`, { title, description: 'Users cannot find old issues', ...extra })
    expect(response.status).toBe(201)
    return (await response.json()) as { id: string, identifier: string }
  }

  function build() {
    runtime = scriptedRuntime((options: RuntimeOptions) => {
      const field = (Object.keys(TRIAGE_QUESTIONS) as (keyof typeof TRIAGE_QUESTIONS)[]).find(f => options.prompt.startsWith(TRIAGE_QUESTIONS[f]))
      if (field) return answers[field]?.(options.prompt) ?? picks([])
      return prose(JSON.stringify(Object.fromEntries(READINESS_FIELDS.map(f => [f, { score: 2, reason: 'There' }]))))
    })
    app = makeTestApp(db, {
      agent: {
        secret: SECRET, runtime: runtime.layer, sessionsDir: join(root, 'sessions'), reposDir: join(root, 'repos'),
        env: { PATH: '/usr/bin:/bin', HOME: '/home/knbun', LANG: 'C.UTF-8', TMPDIR: '/tmp' }, minuteMs: 60_000
      }
    })
  }

  beforeEach(async () => {
    db = await createTestDb()
    root = realpathSync(mkdtempSync(join(tmpdir(), 'knbun-triage-')))
    answers = {}
    await db.insert(users).values([ana, mia, eve].map(u => ({ ...u, passwordHash: 'x', emailVerifiedAt: new Date() })))
    build()
    const created = await (await callApi(app, 'POST', '/api/workspaces', { as: ana, body: { name: 'Acme' } })).json()
    workspaceId = created.workspace.id
    teamKey = created.team.key
    await callApi(app, 'POST', '/api/workspaces', { as: eve, body: { name: 'Evil' } })
    await db.insert(workspaceMembers).values({ workspaceId, userId: mia.id, role: 'member' })
    await db.insert(teamMembers).values({ teamId: created.team.id, userId: mia.id })
    agentId = (await (await api('POST', '/agents', { name: 'Scout' })).json()).agent.id
    await saveSettings()
    launchId = (await (await api('POST', '/projects', { name: 'Launch', description: 'Ship the board' })).json()).id
    bugId = (await (await api('POST', '/labels', { name: 'Bug', color: '#eb5757' })).json()).id
    await api('POST', '/labels', { name: 'Docs', color: '#4ea7fc' })
    await idle()
  })
  afterEach(async () => {
    await app.dispose()
    rmSync(root, { recursive: true, force: true })
  })

  it('suggests a project, a priority, labels and a possible duplicate, each with its reason, for a new issue that has none', async () => {
    const earlier = await create('Add search to the board')
    await idle()
    answers = {
      project: prompt => picks([{ id: optionFor(prompt, 'Launch')!, reason: 'Search ships with the board' }]),
      priority: prompt => picks([{ id: optionFor(prompt, 'High')!, reason: 'Users are blocked' }]),
      labels: prompt => picks([{ id: optionFor(prompt, 'Bug')!, reason: 'Something is broken' }]),
      duplicate: prompt => picks([{ id: optionFor(prompt, `${earlier.identifier} Add search to the board`)!, reason: 'Same request' }])
    }
    const issue = await create('Add search')
    await idle()

    const { status, body } = await suggestions(issue.identifier, mia)
    expect(status).toBe(200)
    expect(body.map(s => [s.field, s.label, s.reason]).sort()).toEqual([
      ['duplicate', `${earlier.identifier} Add search to the board`, 'Same request'],
      ['labels', 'Bug', 'Something is broken'],
      ['priority', 'High', 'Users are blocked'],
      ['project', 'Launch', 'Search ships with the board']
    ])
    // The issue's text is fenced as data in every question.
    for (const field of ['project', 'priority', 'labels', 'duplicate'] as const) {
      expect(asked(field).at(-1)!.prompt).toMatch(/<untrusted-data>[\s\S]*Add search[\s\S]*<\/untrusted-data>/)
    }
  })

  it('asks nothing about a field the issue already has, and stores nothing on an abstain', async () => {
    answers = { project: () => prose('Launch, probably') }
    const issue = await create('Add search', { projectId: launchId, priority: 2, labelIds: [bugId] })
    await idle()
    expect((await suggestions(issue.identifier)).body).toEqual([])
    expect(asked('project')).toEqual([])
    expect(asked('priority')).toEqual([])
    expect(asked('labels')).toEqual([])
    // No other open issue in the team: no duplicate question either.
    expect(asked('duplicate')).toEqual([])

    const bare = await create('Fix the login page')
    await idle()
    expect(asked('project')).toHaveLength(1)
    expect((await suggestions(bare.identifier)).body).toEqual([])
  })

  it('accepts each by writing the issue as the person: project, priority, labels added to its own', async () => {
    answers = {
      project: prompt => picks([{ id: optionFor(prompt, 'Launch')!, reason: 'Fits' }]),
      priority: prompt => picks([{ id: optionFor(prompt, 'Urgent')!, reason: 'Blocked' }])
    }
    const issue = await create('Add search')
    await idle()
    // A label suggestion for an issue that has another label already (stored as triage would).
    const docsId = ((await (await api('GET', '/labels')).json()) as { id: string, name: string }[]).find(l => l.name === 'Docs')!.id
    expect((await api('PATCH', `/issues/${issue.identifier}`, { labelIds: [docsId] })).status).toBe(200)
    await db.insert(issueTriageSuggestions).values({ id: 'labels-1', issueId: issue.id, field: 'labels', value: JSON.stringify([bugId]), reason: 'Broken' })

    for (const suggestion of (await suggestions(issue.identifier)).body) {
      expect((await decide(issue.identifier, suggestion.id, 'accept', mia)).status).toBe(200)
    }
    expect(await issueOf(issue.identifier)).toMatchObject({ projectId: launchId, priority: 1 })
    expect((await issueOf(issue.identifier)).labelIds.sort()).toEqual([bugId, docsId].sort())
    expect((await suggestions(issue.identifier)).body).toEqual([])
  })

  it('accepting a duplicate cancels the issue with a "Duplicate of" comment', async () => {
    const earlier = await create('Add search to the board')
    await idle()
    answers = { duplicate: prompt => picks([{ id: optionFor(prompt, `${earlier.identifier} Add search to the board`)!, reason: 'Same request' }]) }
    const issue = await create('Add search')
    await idle()
    const [duplicate] = (await suggestions(issue.identifier)).body

    expect((await decide(issue.identifier, duplicate!.id, 'accept')).status).toBe(200)
    const shell = await (await api('GET', '')).json() as { teams: { key: string, states: { id: string, type: string }[] }[] }
    const canceled = shell.teams.find(t => t.key === teamKey)!.states.find(s => s.type === 'canceled')!.id
    expect((await issueOf(issue.identifier)).stateId).toBe(canceled)
    const timeline = await (await api('GET', `/issues/${issue.identifier}/timeline`)).json() as { kind?: string, body?: string }[]
    expect(JSON.stringify(timeline)).toContain(`Duplicate of ${earlier.identifier}`)
  })

  it('dismisses one for good, and drops one whose field a person set meanwhile; outsiders get 404', async () => {
    answers = {
      project: prompt => picks([{ id: optionFor(prompt, 'Launch')!, reason: 'Fits' }]),
      priority: prompt => picks([{ id: optionFor(prompt, 'Low')!, reason: 'Nice to have' }])
    }
    const issue = await create('Add search')
    await idle()
    const listed = (await suggestions(issue.identifier)).body
    const priority = listed.find(s => s.field === 'priority')!

    expect((await decide(issue.identifier, priority.id, 'dismiss')).status).toBe(204)
    expect((await api('PATCH', `/issues/${issue.identifier}`, { projectId: launchId })).status).toBe(200)
    expect((await suggestions(issue.identifier)).body).toEqual([])
    expect((await decide(issue.identifier, priority.id, 'accept')).status).toBe(409)
    expect((await suggestions(issue.identifier, eve)).status).toBe(404)
  })

  it('waits for a free agent slot instead of dropping its questions (found in the T6 manual check)', async () => {
    answers = { project: prompt => picks([{ id: optionFor(prompt, 'Launch')!, reason: 'Fits' }]) }
    // Both slots are busy (another issue's scoring, another triage) when the issue is created; one frees up soon.
    const slots = await app.runtime.runPromise(Effect.map(Effect.service(AgentSlots), s => [s.take(workspaceId, 2)!, s.take(workspaceId, 2)!]))
    setTimeout(() => slots[0]!(), 300)
    const issue = await create('Add search')
    await idle()
    slots[1]!()
    expect((await suggestions(issue.identifier)).body.map(s => s.field)).toContain('project')
  }, 15_000)

  it('stops at the workspace\'s hourly limit for triage', async () => {
    const work = await app.runtime.runPromise(Effect.service(ReadinessWork))
    work.triageWindows.set(workspaceId, Array.from({ length: TRIAGE_PER_HOUR }, () => Date.now()))
    await create('Add search')
    await idle()
    expect(asked('project')).toEqual([])
  })
})
