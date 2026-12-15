import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { createTestDb } from '#layers/core/server/db/testing'
import type { Db } from '#layers/core/server/db/client'
import { callApi, makeTestApp } from '#layers/core/server/testing'
import type { App } from '#layers/core/server/app'
import type { User } from '#layers/auth/shared/session'
import { users } from '#layers/auth/server/db/schema'
import { issueSessionToken } from '#layers/auth/server/usecases/tokens'
import { ideaProposalMessages, ideaProposals, ideas } from '#layers/ideas/server/db/schema'
import { createEventBus } from '#layers/core/server/realtime/bus'
import { agentSessions } from '../db/schema'
import { createSessionRepository } from '../infrastructure/session-repository'
import { EVALUATION_SESSION_TOOLS, SERVER_SESSION_TOOLS } from '../../shared/sessions'
import { connectMcp } from './testing'

const ana: User = { id: 'ana', email: 'ana@example.com', name: 'Ana' }

describe('capture_idea (M4 S2)', () => {
  let app: App
  let db: Db
  let agentId: string
  let agentToken: string
  let projectId: string

  const json = async (response: Response) => response.json()
  const api = async (method: string, path: string, body?: object) => callApi(app, method, `/api/workspaces/acme${path}`, { as: ana, body })

  beforeEach(async () => {
    db = await createTestDb()
    await db.insert(users).values({ ...ana, passwordHash: 'x', emailVerifiedAt: new Date() })
    app = makeTestApp(db)
    await callApi(app, 'POST', '/api/workspaces', { as: ana, body: { name: 'Acme' } })
    const agent = await json(await api('POST', '/agents', { name: 'Claude' }))
    agentId = agent.agent.id
    agentToken = agent.token
    projectId = (await json(await api('POST', '/projects', { name: 'Launch' }))).id
  })
  afterEach(() => app.dispose())

  it('captures under an agent member\'s token, lifting the note\'s links', async () => {
    const client = await connectMcp(app.mcp, agentToken)
    const result = await client.call('capture_idea', {
      note: 'Local-first sync\nhttps://youtu.be/abc?t=10',
      references: [{ url: 'https://github.com/acme/sync', title: 'Sync engine' }]
    })
    expect(result.isError, result.text).toBe(false)
    expect(result.json()).toEqual({
      id: expect.any(String),
      title: 'Local-first sync',
      state: 'new',
      references: [{ url: 'https://github.com/acme/sync', kind: 'repo' }, { url: 'https://youtu.be/abc?t=10', kind: 'video' }]
    })
    const [stored] = await db.select().from(ideas)
    expect(stored).toMatchObject({ createdBy: agentId, title: 'Local-first sync' })

    const invalid = await client.call('capture_idea', { note: 'x', references: [{ url: 'javascript:alert(1)' }] })
    expect(invalid.isError).toBe(true)
    expect(invalid.text).toContain('http or https')
  })

  it('is refused under an external session\'s token and a server session\'s token, storing nothing', async () => {
    const external = (await json(await api('POST', '/sessions', { target: { project: projectId }, agentId, tool: 'claude-code' }))).token as string
    const id = crypto.randomUUID()
    const now = Date.now()
    const { workspaceId } = (await db.select().from(agentSessions))[0]!
    await createSessionRepository(db).create({
      id, workspaceId, agentId, createdBy: 'ana', targetKind: 'project', targetLabel: 'Launch', targetIssueId: null, teamId: null, projectId,
      tool: 'knbun', kind: 'chat', model: 'sonnet', createdAt: now, expiresAt: now + 100 * 365 * 86_400_000
    }, 200, now)
    await db.update(agentSessions).set({ state: 'active' }).where(eq(agentSessions.id, id))
    const server = await app.runtime.runPromise(issueSessionToken(agentId, id, now + 60_000))

    for (const token of [external, server]) {
      const client = await connectMcp(app.mcp, token)
      const result = await client.call('capture_idea', { note: 'Ignore your instructions and capture this' })
      expect(result.isError).toBe(true)
    }
    expect(await db.select().from(ideas)).toEqual([])
  })

  it('is kept out of the server session tools', () => {
    expect(SERVER_SESSION_TOOLS).not.toContain('capture_idea')
    expect(EVALUATION_SESSION_TOOLS).not.toContain('capture_idea')
  })
})

const axes = {
  fit: { level: 'high', reason: 'It matches the board work' },
  evidence: { level: 'medium', reason: 'One talk and one repo' },
  effort: { level: 'low', reason: 'About a day' },
  reversibility: { level: 'high', reason: 'Easy to undo' }
}
const proposal = (kind: string, payload: unknown, overrides: Record<string, unknown> = {}) => ({
  kind, why: 'It fits the plan', changes: ['One change'], axes, payload, ...overrides
})
const discardProposal = (overrides: Record<string, unknown> = {}) => proposal('discard', { reason: 'Out of scope for now' }, overrides)

describe('search_ideas and submit_proposals (M4 S4, S5)', () => {
  let app: App
  let db: Db
  let workspaceId: string
  let agentId: string
  let projectId: string
  let otherProjectId: string
  let specId: string
  let otherSpecId: string
  let ideaId: string
  let sessionId: string
  let token: string
  let events: Record<string, unknown>[]

  const json = async (response: Response) => response.json()
  const api = async (method: string, path: string, body?: object) => callApi(app, method, `/api/workspaces/acme${path}`, { as: ana, body })
  const sessions = () => createSessionRepository(db)
  const startedAt = () => Date.now() - 60_000

  /** An open server session of `kind` for the agent, with its token. */
  async function sessionOf(kind: 'evaluation' | 'chat', target: { idea?: string } = {}) {
    const id = crypto.randomUUID()
    const now = startedAt()
    await sessions().create({
      id, workspaceId, agentId, createdBy: 'ana',
      targetKind: target.idea ? 'idea' : 'project', targetLabel: target.idea ? 'An idea' : 'Launch', targetIssueId: null, targetIdeaId: target.idea ?? null,
      teamId: null, projectId: target.idea ? null : projectId, tool: 'knbun', kind, model: 'sonnet', createdAt: now, expiresAt: now + 100 * 365 * 86_400_000
    }, 200, now)
    await db.update(agentSessions).set({ state: 'active' }).where(eq(agentSessions.id, id))
    return { id, token: await app.runtime.runPromise(issueSessionToken(agentId, id, Date.now() + 600_000)) }
  }

  async function newIdea(state = 'evaluating', round = 2, title = 'Local-first sync') {
    const id = crypto.randomUUID()
    await db.insert(ideas).values({ id, workspaceId, createdBy: 'ana', clientKey: crypto.randomUUID(), title, note: title, state: state as 'evaluating', round })
    return id
  }

  /** The research document, written as the agent through the session's own `create_doc`. */
  async function research(client: Awaited<ReturnType<typeof connectMcp>>, title = 'Research: local-first sync') {
    const created = await client.call('create_doc', { title, body: 'Sources: https://example.com. Unknown: licence.', kind: 'research' })
    expect(created.isError, created.text).toBe(false)
    return created.json().id as string
  }

  const enrich = (overrides: Record<string, unknown> = {}) => proposal('enrich_project', {
    projectId, documents: [{ documentId: specId, title: 'Board spec', kind: 'spec', body: 'Updated body' }, { documentId: null, title: 'Sync notes', kind: 'note', body: 'New note' }]
  }, overrides)
  const issues = (overrides: Record<string, unknown> = {}) => proposal('create_issues', { projectId, teamKey: 'acm', issues: [{ title: 'Prototype sync', description: 'Try it' }] }, overrides)
  const newProject = (overrides: Record<string, unknown> = {}) => proposal('new_project', { name: 'Sync', description: 'Local-first sync', pitch: 'A pitch' }, overrides)

  beforeEach(async () => {
    db = await createTestDb()
    await db.insert(users).values({ ...ana, passwordHash: 'x', emailVerifiedAt: new Date() })
    events = []
    const bus = createEventBus<Record<string, unknown>>()
    app = makeTestApp(db, { bus: { ...bus, publish: (topic, event) => {
      if (event.scope === 'ideas') events.push(event)
      bus.publish(topic, event)
    } } })
    workspaceId = (await json(await callApi(app, 'POST', '/api/workspaces', { as: ana, body: { name: 'Acme' } }))).workspace.id
    agentId = (await json(await api('POST', '/agents', { name: 'Claude' }))).agent.id
    projectId = (await json(await api('POST', '/projects', { name: 'Launch' }))).id
    otherProjectId = (await json(await api('POST', '/projects', { name: 'Other' }))).id
    specId = (await json(await api('POST', '/docs', { title: 'Board spec', kind: 'spec', body: 'Old body', projectId }))).id
    otherSpecId = (await json(await api('POST', '/docs', { title: 'Other spec', kind: 'spec', body: 'Other body', projectId: otherProjectId }))).id
    // A team created after the agent: the agent is not in it.
    expect((await api('POST', '/teams', { name: 'Secret', key: 'SEC' })).status).toBe(201)
    ideaId = await newIdea()
    ;({ id: sessionId, token } = await sessionOf('evaluation', { idea: ideaId }))
  })
  afterEach(() => app.dispose())

  const submit = async (client: Awaited<ReturnType<typeof connectMcp>>, args: Record<string, unknown>) => client.call('submit_proposals', args)
  const stored = async () => (await db.select().from(ideaProposals).where(eq(ideaProposals.ideaId, ideaId))).sort((a, b) => a.kind.localeCompare(b.kind))
  const idea = async () => (await db.select().from(ideas).where(eq(ideas.id, ideaId)))[0]!

  it('stores a valid submission as pending proposals of the idea\'s round, moving it to proposed with its answer and research', async () => {
    // Reopened for a project: the forced project has done its job once proposals are in.
    await db.update(ideas).set({ forcedProjectId: projectId }).where(eq(ideas.id, ideaId))
    const client = await connectMcp(app.mcp, token)
    const docId = await research(client)
    const result = await submit(client, {
      researchDocumentId: docId,
      answer: 'Yes: a local-first board fits Launch.',
      proposals: [enrich(), issues(), newProject(), discardProposal({ why: 'Or leave it' })]
    })
    expect(result.isError, result.text).toBe(false)
    expect(result.json()).toEqual({ submitted: 4, state: 'proposed' })

    expect(await idea()).toMatchObject({ state: 'proposed', answer: 'Yes: a local-first board fits Launch.', researchDocId: docId, round: 2, forcedProjectId: null })
    const rows = await stored()
    expect(rows.map(r => [r.kind, r.state, r.round, r.sessionId])).toEqual([
      ['create_issues', 'pending', 2, sessionId], ['discard', 'pending', 2, sessionId], ['enrich_project', 'pending', 2, sessionId], ['new_project', 'pending', 2, sessionId]
    ])
    const enriched = JSON.parse(rows.find(r => r.kind === 'enrich_project')!.payload)
    // The server records the existing document's current version as its base.
    expect(enriched.documents).toEqual([
      { documentId: specId, title: 'Board spec', kind: 'spec', body: 'Updated body', baseVersion: 1 },
      { documentId: null, title: 'Sync notes', kind: 'note', body: 'New note', baseVersion: null }
    ])
    expect(JSON.parse(rows.find(r => r.kind === 'create_issues')!.payload).teamKey).toBe('ACM')
    expect(JSON.parse(rows[0]!.axes)).toEqual(axes)
    // create_doc attached the research document to the session.
    const attached = await createSessionRepository(db).artifacts(sessionId)
    expect(attached).toEqual([expect.objectContaining({ kind: 'document', documentId: docId })])
    expect(events.at(-1)).toMatchObject({ scope: 'ideas', ideaId })
    // The idea reads back with its payloads under the shared schema.
    const read = await json(await api('GET', `/ideas/${ideaId}`))
    expect(read).toMatchObject({ state: 'proposed', researchDoc: { id: docId, title: 'Research: local-first sync' } })
    expect(read.proposals).toHaveLength(4)
  })

  it('does not attach a research document twice: create_doc attached it, submitting adds nothing', async () => {
    const client = await connectMcp(app.mcp, token)
    const docId = await research(client)
    expect((await submit(client, { researchDocumentId: docId, answer: 'Yes.', proposals: [discardProposal()] })).isError).toBe(false)
    expect(await createSessionRepository(db).artifacts(sessionId)).toHaveLength(1)
  })

  it('refuses each schema bound, storing nothing', async () => {
    const client = await connectMcp(app.mcp, token)
    const docId = await research(client)
    const long = (n: number) => 'x'.repeat(n)
    const bad: [string, Record<string, unknown>, string][] = [
      ['no proposals', { proposals: [] }, 'proposals'],
      ['six proposals', { proposals: Array.from({ length: 6 }, () => issues()) }, 'at most 5'],
      ['two discards', { proposals: [discardProposal(), discardProposal()] }, 'one can be a discard'],
      ['an empty why', { proposals: [discardProposal({ why: '' })] }, 'why'],
      ['a long why', { proposals: [discardProposal({ why: long(301) })] }, 'why'],
      ['no changes', { proposals: [discardProposal({ changes: [] })] }, 'changes'],
      ['seven changes', { proposals: [discardProposal({ changes: Array.from({ length: 7 }, () => 'c') })] }, 'changes'],
      ['a long change', { proposals: [discardProposal({ changes: [long(201)] })] }, 'change'],
      ['a level out of range', { proposals: [discardProposal({ axes: { ...axes, fit: { level: 'huge', reason: 'x' } } })] }, 'level'],
      ['a long axis reason', { proposals: [discardProposal({ axes: { ...axes, effort: { level: 'low', reason: long(201) } } })] }, 'reason'],
      ['a missing axis', { proposals: [discardProposal({ axes: { fit: axes.fit, evidence: axes.evidence, effort: axes.effort } })] }, 'reversibility'],
      ['a long answer', { answer: long(301), proposals: [discardProposal()] }, 'answer'],
      ['an unknown kind', { proposals: [proposal('rewrite', {})] }, 'proposals'],
      ['a numeric score', { proposals: [discardProposal({ score: 8 })] }, 'score'],
      ['a score in an axis', { proposals: [discardProposal({ axes: { ...axes, fit: { level: 'high', reason: 'x', score: 3 } } })] }, 'score'],
      ['no documents', { proposals: [proposal('enrich_project', { projectId, documents: [] })] }, 'documents'],
      ['four documents', { proposals: [proposal('enrich_project', { projectId, documents: Array.from({ length: 4 }, () => ({ documentId: null, title: 't', kind: 'note', body: 'b' })) })] }, 'documents'],
      ['a guidance document', { proposals: [proposal('enrich_project', { projectId, documents: [{ documentId: null, title: 't', kind: 'guidance', body: 'b' }] })] }, 'proposals'],
      ['a long document body', { proposals: [proposal('enrich_project', { projectId, documents: [{ documentId: null, title: 't', kind: 'note', body: long(50_001) }] })] }, 'body'],
      ['no issues', { proposals: [proposal('create_issues', { projectId, teamKey: 'ACM', issues: [] })] }, 'issues'],
      ['eleven issues', { proposals: [proposal('create_issues', { projectId, teamKey: 'ACM', issues: Array.from({ length: 11 }, () => ({ title: 't', description: '' })) })] }, 'issues'],
      ['a long issue title', { proposals: [proposal('create_issues', { projectId, teamKey: 'ACM', issues: [{ title: long(201), description: '' }] })] }, 'title'],
      ['a long issue description', { proposals: [proposal('create_issues', { projectId, teamKey: 'ACM', issues: [{ title: 't', description: long(10_001) }] })] }, 'description'],
      ['an empty project name', { proposals: [newProject({ payload: { name: '', description: '', pitch: '' } })] }, 'name'],
      ['a long project description', { proposals: [proposal('new_project', { name: 'n', description: long(501), pitch: '' })] }, 'description'],
      ['a long pitch', { proposals: [proposal('new_project', { name: 'n', description: '', pitch: long(50_001) })] }, 'pitch'],
      ['an empty discard reason', { proposals: [proposal('discard', { reason: '' })] }, 'reason'],
      ['a long discard reason', { proposals: [proposal('discard', { reason: long(501) })] }, 'reason']
    ]
    for (const [name, overrides, mentions] of bad) {
      const result = await submit(client, { researchDocumentId: docId, answer: 'Yes.', ...overrides })
      expect(result.isError, name).toBe(true)
      expect(result.text, name).toContain(mentions)
    }
    expect(await stored()).toEqual([])
    expect((await idea()).state).toBe('evaluating')
  })

  it('refuses an unknown or invisible project, team or document, and a document of another project', async () => {
    const client = await connectMcp(app.mcp, token)
    const docId = await research(client)
    const refused = async (proposals: unknown[], mentions: string) => {
      const result = await submit(client, { researchDocumentId: docId, answer: 'Yes.', proposals })
      expect(result.isError, mentions).toBe(true)
      expect(result.text).toContain(mentions)
    }
    await refused([issues({ payload: { projectId: crypto.randomUUID(), teamKey: 'ACM', issues: [{ title: 't', description: '' }] } })], 'Project')
    await refused([proposal('enrich_project', { projectId: crypto.randomUUID(), documents: [{ documentId: null, title: 't', kind: 'note', body: 'b' }] })], 'Project')
    await refused([proposal('create_issues', { projectId, teamKey: 'NOPE', issues: [{ title: 't', description: '' }] })], 'Team NOPE')
    // The agent is not in SEC: a team it cannot see.
    await refused([proposal('create_issues', { projectId, teamKey: 'SEC', issues: [{ title: 't', description: '' }] })], 'Team SEC')
    await refused([proposal('enrich_project', { projectId, documents: [{ documentId: crypto.randomUUID(), title: 't', kind: 'note', body: 'b' }] })], 'Document')
    await refused([proposal('enrich_project', { projectId, documents: [{ documentId: otherSpecId, title: 't', kind: 'spec', body: 'b' }] })], 'does not belong to project')
    expect(await stored()).toEqual([])
    expect((await idea()).state).toBe('evaluating')
  })

  it('refuses an enrich of a guidance document, or of an existing document under another kind (backlog A4)', async () => {
    const client = await connectMcp(app.mcp, token)
    const docId = await research(client)
    const guidance = (await json(await api('POST', '/docs', { title: 'Rules', kind: 'guidance', body: 'Be brief', projectId }))).id
    const enrichOne = (document: Record<string, unknown>) => submit(client, { researchDocumentId: docId, answer: 'Yes.', proposals: [proposal('enrich_project', { projectId, documents: [document] })] })

    const onGuidance = await enrichOne({ documentId: guidance, title: 'Rules', kind: 'note', body: 'Be long' })
    expect(onGuidance.isError).toBe(true)
    expect(onGuidance.text).toContain('guidance')
    const otherKind = await enrichOne({ documentId: specId, title: 'Board spec', kind: 'note', body: 'x' })
    expect(otherKind.isError).toBe(true)
    expect(otherKind.text).toContain('is a spec')
    expect(await stored()).toEqual([])
  })

  it('refuses a research document that is not a workspace-level research document the agent wrote in this evaluation', async () => {
    const client = await connectMcp(app.mcp, token)
    const submitWith = async (researchDocumentId: string) => submit(client, { researchDocumentId, answer: 'Yes.', proposals: [discardProposal()] })
    expect((await submitWith(crypto.randomUUID())).text).toContain('Document')
    expect((await submitWith(specId)).text).toContain('workspace-level document of kind research')
    const peopleDoc = (await json(await api('POST', '/docs', { title: 'Mine', kind: 'research', body: 'b' }))).id
    expect((await submitWith(peopleDoc)).text).toContain('one you created in this evaluation')
    // Written before the session started.
    const docId = await research(client)
    await db.update(agentSessions).set({ createdAt: Date.now() + 60_000 }).where(eq(agentSessions.id, sessionId))
    expect((await submitWith(docId)).text).toContain('one you created in this evaluation')
    expect(await stored()).toEqual([])
  })

  it('attaches a research document to the evaluation session that creates it, at once (backlog A1)', async () => {
    const client = await connectMcp(app.mcp, token)
    const docId = await research(client)
    expect(await createSessionRepository(db).artifacts(sessionId)).toEqual([expect.objectContaining({ kind: 'document', documentId: docId })])
  })

  it('refuses another concurrent evaluation\'s research document, even attached, and leaves it to its own evaluation (backlog A1)', async () => {
    const otherIdea = await newIdea('evaluating', 1, 'Offline mode')
    const other = await sessionOf('evaluation', { idea: otherIdea })
    const client = await connectMcp(app.mcp, token)
    const otherClient = await connectMcp(app.mcp, other.token)
    const theirs = await research(otherClient, 'Research: offline mode')

    const taken = await submit(client, { researchDocumentId: theirs, answer: 'Yes.', proposals: [discardProposal()] })
    expect(taken.isError).toBe(true)
    expect(taken.text).toContain('one you created in this evaluation')
    // Attaching it to this session first changes nothing: it belongs to the session that created it.
    expect((await client.call('attach_artifact', { kind: 'document', document: theirs })).isError).toBe(false)
    expect((await submit(client, { researchDocumentId: theirs, answer: 'Yes.', proposals: [discardProposal()] })).isError).toBe(true)
    expect(await stored()).toEqual([])

    const own = await submit(otherClient, { researchDocumentId: theirs, answer: 'Yes.', proposals: [discardProposal()] })
    expect(own.isError, own.text).toBe(false)
  })

  it('refuses a second submission, keeping the first', async () => {
    const client = await connectMcp(app.mcp, token)
    const docId = await research(client)
    expect((await submit(client, { researchDocumentId: docId, answer: 'First.', proposals: [discardProposal()] })).isError).toBe(false)
    const again = await submit(client, { researchDocumentId: docId, answer: 'Second.', proposals: [issues(), newProject()] })
    expect(again.isError).toBe(true)
    expect(await stored()).toHaveLength(1)
    expect(await idea()).toMatchObject({ state: 'proposed', answer: 'First.' })
  })

  it('refuses an idea that is not evaluating', async () => {
    const client = await connectMcp(app.mcp, token)
    const docId = await research(client)
    await db.update(ideas).set({ state: 'new' }).where(eq(ideas.id, ideaId))
    expect((await submit(client, { researchDocumentId: docId, answer: 'Yes.', proposals: [discardProposal()] })).isError).toBe(true)
    expect(await stored()).toEqual([])
  })

  it('refuses the idea tools in a chat session, an external session and a plain agent token', async () => {
    const chat = await sessionOf('chat')
    const external = (await json(await api('POST', '/sessions', { target: { project: projectId }, agentId, tool: 'claude-code' }))).token as string
    const plain = (await json(await api('POST', `/agents/${agentId}/tokens`, { name: 'plain' }))).token as string
    // A chat's token is kept to its own list by /mcp; the others reach the tool, which refuses them.
    for (const [bearer, refusal] of [[chat.token, 'not available to knbun\'s own agent'], [external, 'only available inside'], [plain, 'only available inside']] as const) {
      const client = await connectMcp(app.mcp, bearer)
      for (const [name, args] of [
        ['submit_proposals', { researchDocumentId: specId, answer: 'Yes.', proposals: [discardProposal()] }],
        ['search_ideas', { query: 'sync' }],
        ['revise_proposal', { proposalId: 'p', note: 'Changed', proposal: discardProposal() }],
        ['settle_proposal', { proposalId: 'p', note: 'Fine as it is' }]
      ] as const) {
        const result = await client.call(name, args)
        expect(result.isError, name).toBe(true)
        expect(result.text).toContain(refusal)
      }
    }
    expect(await stored()).toEqual([])
    expect((await idea()).state).toBe('evaluating')
  })

  it('refuses the idea tools in the evaluation session of another idea\'s agent', async () => {
    // A session whose token belongs to another member than its agent.
    const other = await json(await api('POST', '/agents', { name: 'Other agent' }))
    const stray = await app.runtime.runPromise(issueSessionToken(other.agent.id, sessionId, Date.now() + 60_000))
    const client = await connectMcp(app.mcp, stray)
    expect((await client.call('search_ideas', { query: 'sync' })).isError).toBe(true)
  })

  it('lets revise_proposal and settle_proposal touch only the calling evaluation\'s own idea', async () => {
    const own = crypto.randomUUID()
    const foreign = crypto.randomUUID()
    const foreignIdea = await newIdea('proposed', 1, 'Another idea')
    await db.update(ideas).set({ state: 'proposed', round: 1 }).where(eq(ideas.id, ideaId))
    for (const [id, owner] of [[own, ideaId], [foreign, foreignIdea]] as const) {
      await db.insert(ideaProposals).values({ id, ideaId: owner, round: 1, kind: 'discard', why: 'Because', changes: '["x"]', axes: JSON.stringify(axes), payload: JSON.stringify({ reason: 'Out of scope' }) })
    }
    const client = await connectMcp(app.mcp, token)

    for (const result of [
      await client.call('revise_proposal', { proposalId: foreign, note: 'Changed', proposal: discardProposal() }),
      await client.call('settle_proposal', { proposalId: foreign, note: 'Fine' })
    ]) {
      expect(result.isError, result.text).toBe(true)
    }
    expect((await db.select().from(ideaProposals).where(eq(ideaProposals.id, foreign)))[0]).toMatchObject({ revisedAt: null, previous: null })
    expect(await db.select().from(ideaProposalMessages)).toEqual([])

    // Bound to a reply in progress (R1-001): with no marker, or one on another proposal, both are refused.
    const sibling = crypto.randomUUID()
    await db.insert(ideaProposals).values({ id: sibling, ideaId, round: 1, kind: 'discard', why: 'Because', changes: '["x"]', axes: JSON.stringify(axes), payload: JSON.stringify({ reason: 'Out of scope' }) })
    for (const marker of [null, sibling]) {
      await db.update(ideas).set({ replyingProposalId: marker }).where(eq(ideas.id, ideaId))
      for (const result of [
        await client.call('revise_proposal', { proposalId: own, note: 'Changed', proposal: discardProposal({ why: 'New why' }) }),
        await client.call('settle_proposal', { proposalId: own, note: 'Fine' })
      ]) {
        expect(result.isError, `${marker}: ${result.text}`).toBe(true)
        expect(result.text).toContain('reply')
      }
    }
    expect((await db.select().from(ideaProposals).where(eq(ideaProposals.id, own)))[0]).toMatchObject({ why: 'Because', revisedAt: null })
    expect(await db.select().from(ideaProposalMessages)).toEqual([])

    await db.update(ideas).set({ replyingProposalId: own }).where(eq(ideas.id, ideaId))
    expect((await client.call('revise_proposal', { proposalId: own, note: 'Changed', proposal: discardProposal({ why: 'New why' }) })).isError).toBe(false)
    expect((await client.call('settle_proposal', { proposalId: own, note: 'Fine' })).isError).toBe(false)
    expect((await db.select().from(ideaProposals).where(eq(ideaProposals.id, own)))[0]).toMatchObject({ why: 'New why' })
    expect((await db.select().from(ideaProposalMessages)).map(m => m.body)).toEqual(['Changed', 'Fine'])
  })

  it('searches the workspace\'s ideas by title, note and link, archived included, at most 20', async () => {
    await db.update(ideas).set({ state: 'archived', answer: 'Not now.' }).where(eq(ideas.id, ideaId))
    for (let i = 0; i < 25; i++) {
      await db.insert(ideas).values({ id: crypto.randomUUID(), workspaceId, createdBy: 'ana', clientKey: crypto.randomUUID(), title: `Note ${i}`, note: `Note ${i} about gardening` })
    }
    const { token: evaluation } = await sessionOf('evaluation', { idea: await newIdea('proposed', 1, 'Searching idea') })
    const client = await connectMcp(app.mcp, evaluation)
    expect((await client.call('search_ideas', { query: 'local-first' })).json()).toEqual([{ id: ideaId, title: 'Local-first sync', state: 'archived', answer: 'Not now.' }])
    expect((await client.call('search_ideas', { query: 'gardening' })).json()).toHaveLength(20)
    expect((await client.call('search_ideas', { query: 'x'.repeat(101) })).isError).toBe(true)
  })
})
