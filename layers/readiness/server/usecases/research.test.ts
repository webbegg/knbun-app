import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Effect } from 'effect'
import { eq, sql } from 'drizzle-orm'
import { createTestDb } from '#layers/core/server/db/testing'
import type { Db } from '#layers/core/server/db/client'
import { callApi, makeTestApp } from '#layers/core/server/testing'
import type { App } from '#layers/core/server/app'
import type { User } from '#layers/auth/shared/session'
import { users } from '#layers/auth/server/db/schema'
import { issueSessionToken } from '#layers/auth/server/usecases/tokens'
import { teamMembers, workspaceMembers } from '#layers/workspace/server/db/schema'
import { agentSessions } from '#layers/agents/server/db/schema'
import type { AgentSettingsRecord } from '#layers/agents/server/domain/ports'
import { createAgentSettingsRepository } from '#layers/agents/server/infrastructure/agent-settings-repository'
import { createSessionRepository } from '#layers/agents/server/infrastructure/session-repository'
import { RunRegistry } from '#layers/agents/server/agent/run-registry'
import { resultMessage, scriptedRuntime } from '#layers/agents/server/agent/runtime-testing'
import type { RunScript, ScriptedRuntime } from '#layers/agents/server/agent/runtime-testing'
import { defaultAgentSettings } from '#layers/agents/server/usecases/agent-settings'
import { connectMcp } from '#layers/agents/server/mcp/testing'
import { RESEARCH_SESSION_TOOLS, serverSessionTools } from '#layers/agents/shared/sessions'
import { READINESS_FIELDS } from '../../shared/readiness'
import { issueDescriptionProposals } from '../db/schema'
import { ReadinessWork } from '../infrastructure/readiness-work'

// Research below the gate (M5 S5): an owner's press starts a research session on the issue;
// it writes a cited document and proposes a description, which only an accept writes.

const ana: User = { id: 'ana', email: 'ana@example.com', name: 'Ana' }
const mia: User = { id: 'mia', email: 'mia@example.com', name: 'Mia' }
const eve: User = { id: 'eve', email: 'eve@example.com', name: 'Eve' }
const SECRET = 'an-agent-secret-that-is-long-enough-0123'
const NOW = Date.UTC(2026, 11, 15, 12)

const prose = (text: string): RunScript => [{ type: 'assistant', content: [{ type: 'text', text }] }, resultMessage({ result: text })]
const scored = (score: 0 | 1 | 2, overrides: Record<string, 0 | 1 | 2> = {}) =>
  prose(JSON.stringify(Object.fromEntries(READINESS_FIELDS.map(f => [f, { score: overrides[f] ?? score, reason: `About ${f}` }]))))

interface Proposal { id: string, state: string, description: string, why: string, baseDescription: string, researchDoc: { id: string, title: string } | null }

describe('research below the gate (M5 S5)', () => {
  let db: Db
  let app: App
  let runtime: ScriptedRuntime
  let root: string
  let workspaceId: string
  let agentId: string
  let teamKey: string
  let answer: () => RunScript

  const api = (method: string, path: string, body?: object, as = ana) => callApi(app, method, `/api/workspaces/acme${path}`, { as, body })
  const saveSettings = (overrides: Partial<AgentSettingsRecord> = {}) =>
    createAgentSettingsRepository(db).save({ ...defaultAgentSettings(workspaceId), agentId, updatedAt: NOW, updatedBy: 'ana', ...overrides })
  const idle = () => app.runtime.runPromise(Effect.flatMap(Effect.service(ReadinessWork), work => work.settled()))
  const settledRun = (id: string) => app.runtime.runPromise(Effect.flatMap(Effect.service(RunRegistry), registry => registry.settled(id)))
  const researchCalls = () => runtime.calls.filter(call => call.model !== 'haiku')
  const research = (key: string, as = ana) => api('POST', `/issues/${key}/readiness/research`, undefined, as)
  const proposal = async (key: string, as = ana) => (await (await api('GET', `/issues/${key}/readiness/proposal`, undefined, as)).json()) as Proposal | null
  const accept = (key: string, id: string, body: object = {}, as = ana) => api('POST', `/issues/${key}/readiness/proposal/${id}/accept`, body, as)
  const reject = (key: string, id: string, body: object = {}, as = ana) => api('POST', `/issues/${key}/readiness/proposal/${id}/reject`, body, as)
  const issueOf = async (key: string) => (await (await api('GET', `/issues/${key}`)).json()) as { id: string, description: string, updatedBy?: unknown }

  /** A Backlog issue scored below the gate (scope at 0). */
  async function heldIssue(title = 'Add search') {
    answer = () => scored(2, { scope: 0 })
    const response = await api('POST', `/teams/${teamKey}/issues`, { title, description: 'Users cannot find old issues' })
    const issue = (await response.json()) as { id: string, identifier: string }
    await idle()
    return issue
  }

  /** Starts the research and connects to /mcp with its session's token, as the agent. */
  async function started(key: string) {
    const response = await research(key)
    expect(response.status).toBe(200)
    const { session } = (await response.json()) as { session: { id: string } }
    const token = await app.runtime.runPromise(issueSessionToken(agentId, session.id, Date.now() + 600_000))
    return { sessionId: session.id, client: await connectMcp(app.mcp, token) }
  }
  const writeDoc = async (client: Awaited<ReturnType<typeof connectMcp>>) => {
    const created = await client.call('create_doc', { title: 'Research: search', body: 'Sources: https://example.com', kind: 'research' })
    expect(created.isError, created.text).toBe(false)
    return created.json().id as string
  }
  const propose = (client: Awaited<ReturnType<typeof connectMcp>>, args: Record<string, unknown>) =>
    client.call('propose_description', { description: 'Users search by title and label.\n\nOut of scope: full text.', why: 'States the scope', ...args })

  beforeEach(async () => {
    db = await createTestDb()
    root = realpathSync(mkdtempSync(join(tmpdir(), 'knbun-research-')))
    answer = () => scored(2)
    await db.insert(users).values([ana, mia, eve].map(u => ({ ...u, passwordHash: 'x', emailVerifiedAt: new Date() })))
    // The decision model answers what `answer` says; the research run waits, driven by the test over /mcp.
    runtime = scriptedRuntime(options => options.model === 'haiku' ? answer() : { messages: [{ type: 'init', sessionId: 'sdk-1', apiKeySource: 'none' }], hang: true })
    app = makeTestApp(db, {
      agent: {
        secret: SECRET, runtime: runtime.layer, sessionsDir: join(root, 'sessions'), reposDir: join(root, 'repos'),
        env: { PATH: '/usr/bin:/bin', HOME: '/home/knbun', LANG: 'C.UTF-8', TMPDIR: '/tmp' }, minuteMs: 60_000,
        fetch: async () => new Response('{}', { status: 401, headers: { 'www-authenticate': 'Bearer realm="knbun"' } })
      }
    })
    const created = await (await callApi(app, 'POST', '/api/workspaces', { as: ana, body: { name: 'Acme' } })).json()
    workspaceId = created.workspace.id
    teamKey = created.team.key
    await callApi(app, 'POST', '/api/workspaces', { as: eve, body: { name: 'Evil' } })
    await db.insert(workspaceMembers).values({ workspaceId, userId: mia.id, role: 'member' })
    await db.insert(teamMembers).values({ teamId: created.team.id, userId: mia.id })
    agentId = (await (await api('POST', '/agents', { name: 'Scout' })).json()).agent.id
    await saveSettings()
  })
  afterEach(async () => {
    for (const session of await db.select().from(agentSessions)) {
      await app.runtime.runPromise(Effect.flatMap(Effect.service(RunRegistry), registry => registry.abort(session.id, { by: 'stop' })))
      await settledRun(session.id)
    }
    await app.dispose()
    rmSync(root, { recursive: true, force: true })
  })

  it('is for owners and admins, only below the gate; it starts a research session on the issue naming what holds it', async () => {
    const issue = await heldIssue()
    expect((await research(issue.identifier, mia)).status).toBe(403)
    expect((await research(issue.identifier, eve)).status).toBe(404)
    answer = () => scored(2)
    const ready = await api('POST', `/teams/${teamKey}/issues`, { title: 'Ready one', description: 'All there' })
    await idle()
    const readyKey = ((await ready.json()) as { identifier: string }).identifier
    const refused = await research(readyKey)
    expect(refused.status).toBe(409)
    expect(await refused.json()).toMatchObject({ data: { reason: 'NotBelowGate' } })

    const { sessionId } = await started(issue.identifier)
    const [session] = await db.select().from(agentSessions).where(eq(agentSessions.id, sessionId))
    expect(session).toMatchObject({ kind: 'research', targetKind: 'issue', targetIssueId: issue.id, createdBy: 'ana' })
    for (let i = 0; i < 400 && researchCalls().length === 0; i++) await new Promise(resolve => setTimeout(resolve, 5))
    const [call] = researchCalls()
    expect(call!.prompt).toContain('Scope')
    expect(call!.prompt).toContain('propose_description')
    expect(call!.prompt).toMatch(/<untrusted-data>[\s\S]*About scope[\s\S]*<\/untrusted-data>/)
    expect(serverSessionTools('research')).toEqual(RESEARCH_SESSION_TOOLS)
    expect(RESEARCH_SESSION_TOOLS).toContain('propose_description')
  })

  it('stores a proposed description from that session, with its research document; a second one replaces it', async () => {
    const issue = await heldIssue()
    const { client } = await started(issue.identifier)
    const docId = await writeDoc(client)

    const first = await propose(client, { researchDocumentId: docId })
    expect(first.isError, first.text).toBe(false)
    expect(await proposal(issue.identifier, mia)).toMatchObject({
      state: 'pending', description: 'Users search by title and label.\n\nOut of scope: full text.', why: 'States the scope',
      baseDescription: 'Users cannot find old issues', researchDoc: { id: docId, title: 'Research: search' }
    })

    expect((await propose(client, { researchDocumentId: docId, description: 'Second take' })).isError).toBe(false)
    expect((await proposal(issue.identifier))!.description).toBe('Second take')
    expect(await db.select().from(issueDescriptionProposals).where(eq(issueDescriptionProposals.state, 'pending'))).toHaveLength(1)
  })

  it('refuses propose_description outside that research session, with another session\'s document, or after the issue changed', async () => {
    const issue = await heldIssue()
    const other = await heldIssue('Add filters')
    const { client } = await started(issue.identifier)
    const docId = await writeDoc(client)

    // Another research session, on another issue: its document is not this session's.
    const { client: otherClient } = await started(other.identifier)
    const theirs = await writeDoc(otherClient)
    const taken = await propose(client, { researchDocumentId: theirs })
    expect(taken.isError).toBe(true)
    expect(taken.text).toContain('one you created in this session')

    // A chat session on the issue.
    const chatId = crypto.randomUUID()
    const now = Date.now()
    await createSessionRepository(db).create({
      id: chatId, workspaceId, agentId, createdBy: 'ana', targetKind: 'issue', targetLabel: issue.identifier, targetIssueId: issue.id, targetIdeaId: null,
      teamId: null, projectId: null, tool: 'knbun', kind: 'chat', model: 'sonnet', createdAt: now, expiresAt: now + 3_600_000
    }, 200, now)
    await db.update(agentSessions).set({ state: 'active' }).where(eq(agentSessions.id, chatId))
    const chat = await connectMcp(app.mcp, await app.runtime.runPromise(issueSessionToken(agentId, chatId, Date.now() + 600_000)))
    expect((await propose(chat, { researchDocumentId: docId })).isError).toBe(true)

    // The issue changed after the session started.
    await db.run(sql`UPDATE issues SET updated_at = ${Date.now() + 60_000} WHERE id = ${issue.id}`)
    const stale = await propose(client, { researchDocumentId: docId })
    expect(stale.isError).toBe(true)
    expect(stale.text).toContain('changed since')
    expect(await proposal(issue.identifier)).toBeNull()
  })

  it('accepts as the approver, writing the description; refuses a stale base, a member, and edits the text when given', async () => {
    const issue = await heldIssue()
    const { client } = await started(issue.identifier)
    const docId = await writeDoc(client)
    await propose(client, { researchDocumentId: docId })
    const pending = (await proposal(issue.identifier))!

    expect((await accept(issue.identifier, pending.id, {}, mia)).status).toBe(403)
    expect((await accept(issue.identifier, pending.id, { description: 'My own words' })).status).toBe(200)
    expect((await issueOf(issue.identifier)).description).toBe('My own words')
    expect((await db.select().from(issueDescriptionProposals).where(eq(issueDescriptionProposals.id, pending.id)))[0]).toMatchObject({ state: 'edited', decidedBy: 'ana' })
    expect(await proposal(issue.identifier)).toBeNull()

    // A second proposal, then someone edits the description before the accept.
    await db.run(sql`UPDATE issues SET updated_at = 0 WHERE id = ${issue.id}`)
    await propose(client, { researchDocumentId: docId })
    const next = (await proposal(issue.identifier))!
    expect((await api('PATCH', `/issues/${issue.identifier}`, { description: 'Someone else' })).status).toBe(200)
    const stale = await accept(issue.identifier, next.id)
    expect(stale.status).toBe(409)
    expect(await stale.json()).toMatchObject({ data: { reason: 'ProposalStale' } })
    expect((await issueOf(issue.identifier)).description).toBe('Someone else')
  })

  it('checks the issue again at once after an accept, past the hourly limit (found in the T4 manual check)', async () => {
    const issue = await heldIssue()
    const { client } = await started(issue.identifier)
    await propose(client, { researchDocumentId: await writeDoc(client) })
    const pending = (await proposal(issue.identifier))!
    answer = () => scored(2)

    expect((await accept(issue.identifier, pending.id)).status).toBe(200)
    await idle()

    // Checked within the hour already: only the accept's own check could score it now.
    const response = await api('GET', `/issues/${issue.identifier}/readiness`)
    expect(await response.json()).toMatchObject({ state: 'scored', verdict: 'ready', outOfDate: false })
  })

  it('rejects with an optional reason, leaving the issue as it is', async () => {
    const issue = await heldIssue()
    const { client } = await started(issue.identifier)
    await propose(client, { researchDocumentId: await writeDoc(client) })
    const pending = (await proposal(issue.identifier))!

    expect((await reject(issue.identifier, pending.id, { reason: 'Too long' })).status).toBe(200)
    expect((await db.select().from(issueDescriptionProposals).where(eq(issueDescriptionProposals.id, pending.id)))[0]).toMatchObject({ state: 'rejected', rejectReason: 'Too long', decidedBy: 'ana' })
    expect((await issueOf(issue.identifier)).description).toBe('Users cannot find old issues')
    expect((await reject(issue.identifier, pending.id)).status).toBe(409)
  })
})
