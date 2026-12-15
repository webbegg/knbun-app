import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Effect } from 'effect'
import { and, eq, sql } from 'drizzle-orm'
import { liveUpdatesOn } from '#layers/core/server/realtime/live-updates'
import { createTestDb } from '#layers/core/server/db/testing'
import type { Db } from '#layers/core/server/db/client'
import { callApi, makeTestApp } from '#layers/core/server/testing'
import { createEventBus } from '#layers/core/server/realtime/bus'
import type { App } from '#layers/core/server/app'
import { workspaceTopic } from '#layers/core/shared/realtime'
import type { User } from '#layers/auth/shared/session'
import { users } from '#layers/auth/server/db/schema'
import { teamMembers, workspaceMembers } from '#layers/workspace/server/db/schema'
import { agentSessions } from '#layers/agents/server/db/schema'
import { createSessionRepository } from '#layers/agents/server/infrastructure/session-repository'
import { ideaProposals, ideas } from '../db/schema'
import { retryEvaluations } from './evaluation'
import { acceptProposal } from './decide'
import { Docs } from '#layers/docs/server/domain/ports'

// Deciding proposals (M4 S6) through the whole app: the HTTP endpoints, the real use-cases of
// docs, issues and projects, over a throwaway database. Proposals are stored directly.

const ana: User = { id: 'ana', email: 'ana@example.com', name: 'Ana' }
const mia: User = { id: 'mia', email: 'mia@example.com', name: 'Mia' }
const cat: User = { id: 'cat', email: 'cat@example.com', name: 'Cat' }
const eve: User = { id: 'eve', email: 'eve@example.com', name: 'Eve' }
const axes = {
  fit: { level: 'high', reason: 'Fits' },
  evidence: { level: 'medium', reason: 'One talk' },
  effort: { level: 'low', reason: 'A day' },
  reversibility: { level: 'high', reason: 'Easy to undo' }
}
const DAY = 24 * 60 * 60 * 1000

type Payload = Record<string, unknown>
/** A response body as these tests read it. */
interface Json {
  id: string
  state: string
  statusMessage: string
  data: { reason: string }
  proposals: { state: string, applyError: string | null, applied: ({ item: number, documentId: string } & Record<string, unknown>)[] }[]
  [key: string]: unknown
}
type Seed = { kind: 'enrich_project' | 'create_issues' | 'new_project' | 'discard', payload: Payload, state?: 'pending' | 'accepted' | 'edited' | 'rejected', round?: number }

describe('deciding proposals (S6)', () => {
  let db: Db
  let app: App
  let workspaceId: string
  let teamKey: string
  let agentId: string
  let projectId: string
  let docId: string
  let announced: Record<string, unknown>[]
  /** When set, the next `db.batch` the app makes waits here: a decision held while it applies. */
  let hold: { entered: () => void, released: Promise<void> } | null = null

  /** The app's view of `real`, with the next batch held while `hold` is set. */
  const gated = (real: Db): Db => new Proxy(real, {
    get(target, property) {
      const value = Reflect.get(target, property, target)
      if (property !== 'batch') {
        return typeof value === 'function' ? value.bind(target) : value
      }
      return async (...args: unknown[]) => {
        const held = hold
        hold = null
        if (held) {
          held.entered()
          await held.released
        }
        return (value as (...a: unknown[]) => unknown).apply(target, args)
      }
    }
  })
  /** Holds the next batch; `entered` resolves once something waits in it. */
  const holdNextBatch = () => {
    let entered!: () => void
    let release!: () => void
    const reached = new Promise<void>((resolve) => {
      entered = resolve
    })
    const released = new Promise<void>((resolve) => {
      release = resolve
    })
    hold = { entered, released }
    return { reached, release }
  }
  const runJob = () => app.runtime.runPromise(retryEvaluations().pipe(Effect.provide(liveUpdatesOn(null))) as never)

  const api = (method: string, path: string, body?: object, as = ana) => callApi(app, method, `/api/workspaces/acme${path}`, { as, body })
  const json = async (response: Response) => (await response.json()) as Json
  const accept = (ideaId: string, proposalId: string, body: object = {}, as = ana) => api('POST', `/ideas/${ideaId}/proposals/${proposalId}/accept`, body, as)
  const reject = (ideaId: string, proposalId: string, body: object = {}, as = ana) => api('POST', `/ideas/${ideaId}/proposals/${proposalId}/reject`, body, as)
  const row = async (id: string) => (await db.select().from(ideaProposals).where(eq(ideaProposals.id, id)))[0]!
  const idea = async (id: string) => (await db.select().from(ideas).where(eq(ideas.id, id)))[0]!
  const sessionState = async (id: string) => (await db.select().from(agentSessions).where(eq(agentSessions.id, id)))[0]!.state
  const docsOf = async (project: string) => (await (await api('GET', `/docs?projectId=${project}`)).json()) as { id: string, title: string, kind: string }[]
  const doc = async (id: string) => json(await api('GET', `/docs/${id}`))
  const revisions = async (id: string) => (await (await api('GET', `/docs/${id}/revisions`)).json()) as { id: string, idea: { id: string, title: string } | null }[]
  const issuesOf = async () => await db.all<{ title: string, description: string, project_id: string | null, number: number }>(sql`SELECT title, description, project_id, number FROM issues ORDER BY number`)
  const projectsNamed = async (name: string) => await db.all<{ id: string, name: string, status: string }>(sql`SELECT id, name, status FROM projects WHERE name = ${name}`)

  const enrich = (documents: Payload[], project = projectId): Seed => ({ kind: 'enrich_project', payload: { projectId: project, documents } })
  const existing = (extra: Payload = {}) => ({ documentId: docId, title: 'Spec', kind: 'spec', body: 'Proposed spec', baseVersion: 1, ...extra })
  const fresh = (extra: Payload = {}) => ({ documentId: null, title: 'Notes', kind: 'note', body: 'New notes', baseVersion: null, ...extra })
  const issues = (titles: string[]): Seed => ({ kind: 'create_issues', payload: { projectId, teamKey, issues: titles.map(title => ({ title, description: `About ${title}` })) } })
  const newProject: Seed = { kind: 'new_project', payload: { name: 'Board', description: 'A board', pitch: '# Pitch\nWhy' } }
  const discard = (reason = 'Out of scope'): Seed => ({ kind: 'discard', payload: { reason } })

  /** A `proposed` idea with the proposals (current round unless given) and, optionally, an evaluation session. */
  async function seed(proposals: Seed[], options: { round?: number, session?: 'active' | 'awaitingInput' | 'error' | 'running' | null } = {}) {
    const id = crypto.randomUUID()
    const round = options.round ?? 1
    const now = Date.now()
    await db.insert(ideas).values({ id, workspaceId, createdBy: 'mia', clientKey: crypto.randomUUID(), title: 'Try htmx', note: 'Try htmx', state: 'proposed', round, answer: 'Yes', createdAt: new Date(now), updatedAt: new Date(now) })
    const ids: string[] = []
    for (const [index, p] of proposals.entries()) {
      const proposalId = crypto.randomUUID()
      ids.push(proposalId)
      await db.insert(ideaProposals).values({
        id: proposalId, ideaId: id, round: p.round ?? round, kind: p.kind, state: p.state ?? 'pending', why: 'Because',
        changes: JSON.stringify(['A change']), axes: JSON.stringify(axes), payload: JSON.stringify(p.payload), createdAt: new Date(now + index)
      })
    }
    let sessionId: string | null = null
    if (options.session !== null && options.session !== undefined) {
      sessionId = crypto.randomUUID()
      await createSessionRepository(db).create({
        id: sessionId, workspaceId, agentId, createdBy: 'ana', targetKind: 'idea', targetLabel: 'Try htmx', targetIssueId: null, targetIdeaId: id,
        teamId: null, projectId: null, tool: 'knbun', kind: 'evaluation', model: 'sonnet', createdAt: now, expiresAt: now + 100 * 365 * DAY
      }, 200, now)
      const running = options.session === 'running'
      await db.update(agentSessions).set({ state: options.session === 'running' ? 'active' : options.session, runningSince: running ? now : null }).where(eq(agentSessions.id, sessionId))
    }
    return { id, proposals: ids, sessionId }
  }

  beforeEach(async () => {
    db = await createTestDb()
    await db.insert(users).values([ana, mia, cat, eve].map(u => ({ ...u, passwordHash: 'x', emailVerifiedAt: new Date() })))
    const bus = createEventBus<Record<string, unknown>>()
    hold = null
    app = makeTestApp(gated(db), { bus })
    const created = await (await callApi(app, 'POST', '/api/workspaces', { as: ana, body: { name: 'Acme' } })).json()
    workspaceId = created.workspace.id
    teamKey = created.team.key
    await callApi(app, 'POST', '/api/workspaces', { as: eve, body: { name: 'Evil' } })
    await db.insert(workspaceMembers).values([{ workspaceId, userId: mia.id, role: 'member' }, { workspaceId, userId: cat.id, role: 'admin' }])
    await db.insert(teamMembers).values({ teamId: created.team.id, userId: cat.id })
    agentId = (await (await api('POST', '/agents', { name: 'Scout' })).json()).agent.id
    projectId = (await (await api('POST', '/projects', { name: 'Launch' })).json()).id
    docId = (await (await api('POST', '/docs', { title: 'Spec', kind: 'spec', body: 'Old spec', projectId })).json()).id
    announced = []
    bus.subscribe([workspaceTopic(workspaceId)], message => announced.push(message))
  })
  afterEach(() => app.dispose())

  // -------------------------------------------------------------------------------------------
  describe('enrich_project', () => {
    it('accepts: updates and creates documents as the approver, each revision carrying the idea; the idea resolves', async () => {
      const { id, proposals } = await seed([enrich([existing(), fresh()])])
      announced = []

      const response = await accept(id, proposals[0]!, {}, cat)

      expect(response.status).toBe(200)
      const detail = await json(response)
      expect(detail.state).toBe('resolved')
      expect(detail.proposals[0]).toMatchObject({ state: 'accepted', applyError: null })
      const created = detail.proposals[0]!.applied.find(a => a.item === 1)!.documentId
      expect(detail.proposals[0]!.applied).toEqual([{ item: 0, documentId: docId }, { item: 1, documentId: created }])
      expect(await doc(docId)).toMatchObject({ body: 'Proposed spec', version: 2, updatedBy: { id: 'cat' } })
      expect(await doc(created)).toMatchObject({ title: 'Notes', kind: 'note', body: 'New notes', projectId, createdBy: { id: 'cat' } })
      expect((await revisions(docId))[0]).toMatchObject({ idea: { id, title: 'Try htmx' } })
      expect((await revisions(created)).map(r => r.idea)).toEqual([{ id, title: 'Try htmx' }])
      expect(announced).toContainEqual(expect.objectContaining({ scope: 'ideas', ideaId: id }))
      expect(await row(proposals[0]!)).toMatchObject({ decidedBy: 'cat', applyError: null })
      expect((await row(proposals[0]!)).decidedAt).toBeGreaterThan(0)
    })

    it('edits: the edited documents are written, the state is edited and the edited payload kept', async () => {
      const { id, proposals } = await seed([enrich([existing()])])

      const response = await accept(id, proposals[0]!, { edits: { documents: [{ documentId: docId, title: 'Spec', kind: 'spec', body: 'My own words' }] } })

      expect(response.status).toBe(200)
      expect(await doc(docId)).toMatchObject({ body: 'My own words', version: 2 })
      const stored = await row(proposals[0]!)
      expect(stored.state).toBe('edited')
      // The stored base survives the edit, matched by document.
      expect(JSON.parse(stored.payload).documents).toEqual([{ documentId: docId, title: 'Spec', kind: 'spec', body: 'My own words', baseVersion: 1 }])
    })

    it('refuses edits that break the proposal schema, or add fields: 400, nothing applied', async () => {
      const { id, proposals } = await seed([enrich([existing()])])
      for (const edits of [{ documents: [] }, { documents: [{ documentId: docId, title: '', kind: 'spec', body: 'x' }] }, { score: 9 }, { documents: [existing({ kind: 'guidance' })] }]) {
        expect((await accept(id, proposals[0]!, { edits })).status, JSON.stringify(edits)).toBe(400)
      }
      expect(await doc(docId)).toMatchObject({ body: 'Old spec', version: 1 })
      expect((await row(proposals[0]!)).state).toBe('pending')
    })

    it('gives 409 ProposalStale for a document that changed since it was read, applying nothing (even an item before it)', async () => {
      const { id, proposals } = await seed([enrich([fresh(), existing()])])
      await api('PATCH', `/docs/${docId}`, { body: 'Someone else', version: 1 })

      const response = await accept(id, proposals[0]!)

      expect(response.status).toBe(409)
      expect(await json(response)).toMatchObject({ statusMessage: 'The document changed since you read it; reload', data: { reason: 'ProposalStale' } })
      expect((await docsOf(projectId)).map(d => d.title)).toEqual(['Spec'])
      expect(await doc(docId)).toMatchObject({ body: 'Someone else' })
      expect(await row(proposals[0]!)).toMatchObject({ state: 'pending', applied: null })
    })

    it('compares with the client\'s baseVersions when given, instead of the stored bases', async () => {
      const { id, proposals } = await seed([enrich([existing()])])
      await api('PATCH', `/docs/${docId}`, { body: 'Someone else', version: 1 })

      // The client showed version 1 (the stored base is 1 too): stale. Showing version 2 passes.
      expect((await accept(id, proposals[0]!, { baseVersions: { [docId]: 1 } })).status).toBe(409)
      const fine = await accept(id, proposals[0]!, { baseVersions: { [docId]: 2 } })
      expect(fine.status).toBe(200)
      expect(await doc(docId)).toMatchObject({ body: 'Proposed spec', version: 3 })
    })

    it('refuses to write a guidance document: guidance changes only through Keep (backlog A4)', async () => {
      const guidance = (await (await api('POST', '/docs', { title: 'Rules', kind: 'guidance', body: 'Be brief', projectId })).json()).id
      const { id, proposals } = await seed([enrich([existing({ documentId: guidance, title: 'Rules', kind: 'note', body: 'Be long' })])])

      const response = await accept(id, proposals[0]!)

      expect(response.status).toBe(400)
      expect((await json(response)).statusMessage).toContain('guidance')
      expect(await doc(guidance)).toMatchObject({ body: 'Be brief', version: 1 })
      expect((await row(proposals[0]!)).state).toBe('pending')
    })

    it('refuses an existing document under another kind than its own, stored or edited (backlog A4)', async () => {
      const stored = await seed([enrich([existing({ kind: 'note' })])])
      const response = await accept(stored.id, stored.proposals[0]!)
      expect(response.status).toBe(400)
      expect((await json(response)).statusMessage).toContain('is a spec')

      const fine = await seed([enrich([existing()])])
      const edited = await accept(fine.id, fine.proposals[0]!, { edits: { documents: [{ documentId: docId, title: 'Spec', kind: 'decision', body: 'x' }] } })
      expect(edited.status).toBe(400)
      expect(await doc(docId)).toMatchObject({ kind: 'spec', body: 'Old spec', version: 1 })
    })

    it('gives 409 ProposalStale, not ApplyFailed, when a document changes between the check and the write (backlog A5)', async () => {
      const { id, proposals } = await seed([enrich([fresh(), existing()])])
      // Someone saves the spec after the checks passed, just before the proposal writes it.
      const result = await app.runtime.runPromise(Effect.gen(function* () {
        const docs = yield* Docs
        let bumped = false
        const racing = new Proxy(docs, {
          get: (target, method) => method !== 'update'
            ? target[method as keyof typeof target]
            : (...args: Parameters<typeof target.update>) => Effect.suspend(() => {
                if (bumped) return target.update(...args)
                bumped = true
                return Effect.promise(() => db.run(sql`UPDATE documents SET version = version + 1, body = 'Someone else' WHERE id = ${docId}`)).pipe(Effect.andThen(target.update(...args)))
              })
        })
        return yield* Effect.result(acceptProposal(ana.id, 'acme', id, proposals[0]!, {}).pipe(Effect.provideService(Docs, racing)))
      }).pipe(Effect.provide(liveUpdatesOn(null))) as never) as { _tag: string, failure?: { reason?: string, message?: string } }

      expect(result).toMatchObject({ _tag: 'Failure', failure: { reason: 'ProposalStale' } })
      expect(result.failure?.message).toContain('changed since you read it')
      expect(await doc(docId)).toMatchObject({ body: 'Someone else' })
      // What was applied before it is recorded, so a retry applies only what is missing.
      const pending = await row(proposals[0]!)
      expect(pending.state).toBe('pending')
      expect(JSON.parse(pending.applied!).items).toHaveLength(1)
    })

    it('gives 409 ProposalStale for a missing project or document', async () => {
      const gone = await seed([enrich([existing()], 'missing-project')])
      expect(await json(await accept(gone.id, gone.proposals[0]!))).toMatchObject({ statusMessage: 'The project no longer exists; reload', data: { reason: 'ProposalStale' } })

      const missingDoc = await seed([enrich([existing({ documentId: 'missing-doc' })])])
      const response = await accept(missingDoc.id, missingDoc.proposals[0]!)
      expect(response.status).toBe(409)
      expect(await json(response)).toMatchObject({ data: { reason: 'ProposalStale' } })
    })
  })

  // -------------------------------------------------------------------------------------------
  describe('create_issues', () => {
    it('accepts: an issue per item in the team and project, each ending in the From idea line; edited changes them', async () => {
      const { id, proposals } = await seed([issues(['First', 'Second'])])

      const response = await accept(id, proposals[0]!, {}, cat)

      expect(response.status).toBe(200)
      const found = await issuesOf()
      expect(found.map(i => i.title)).toEqual(['First', 'Second'])
      expect(found.every(i => i.project_id === projectId)).toBe(true)
      expect(found[0]!.description).toBe(`About First\n\nFrom idea: [Try htmx](/acme/ideas/${id})`)
      const detail = await json(response)
      expect(detail.proposals[0]!.applied).toEqual([{ item: 0, issueKey: `${teamKey}-1` }, { item: 1, issueKey: `${teamKey}-2` }])
      expect(detail.state).toBe('resolved')
      expect((await db.all<{ creator_id: string }>(sql`SELECT creator_id FROM issues`)).map(i => i.creator_id)).toEqual(['cat', 'cat'])
    })

    it('edits: the edited issues are created and the state is edited', async () => {
      const { id, proposals } = await seed([issues(['First'])])

      const response = await accept(id, proposals[0]!, { edits: { issues: [{ title: 'Mine', description: '' }] } })

      expect(response.status).toBe(200)
      expect((await issuesOf()).map(i => [i.title, i.description])).toEqual([['Mine', `From idea: [Try htmx](/acme/ideas/${id})`]])
      expect((await row(proposals[0]!)).state).toBe('edited')
    })

    it('gives 409 ProposalStale for a missing team', async () => {
      const { id, proposals } = await seed([issues(['First'])])
      const response = await accept(id, proposals[0]!, { edits: { teamKey: 'NOPE' } })
      expect(response.status).toBe(409)
      expect(await json(response)).toMatchObject({ data: { reason: 'ProposalStale' } })
      expect(await issuesOf()).toEqual([])
    })

    it('keeps the proposal pending after a partial failure (ApplyFailed), and a retry creates only the missing issues', async () => {
      const { id, proposals } = await seed([issues(['One', 'Boom', 'Three'])])
      await db.run(sql`CREATE TRIGGER boom BEFORE INSERT ON issues WHEN NEW.title = 'Boom' BEGIN SELECT RAISE(ABORT, 'disk on fire'); END`)

      const failed = await accept(id, proposals[0]!)

      expect(failed.status).toBe(409)
      expect(await json(failed)).toMatchObject({ data: { reason: 'ApplyFailed' } })
      expect((await issuesOf()).map(i => i.title)).toEqual(['One'])
      const pending = await row(proposals[0]!)
      expect(pending).toMatchObject({ state: 'pending', decidedBy: null })
      expect(pending.applyError).toEqual(expect.any(String))
      expect(JSON.parse(pending.applied!)).toEqual({ edited: false, items: [{ item: 0, issueKey: `${teamKey}-1` }] })
      expect((await idea(id)).state).toBe('proposed')
      expect((await json(await api('GET', `/ideas/${id}`))).proposals[0]).toMatchObject({ state: 'pending', applyError: pending.applyError })

      await db.run(sql`DROP TRIGGER boom`)
      const retried = await accept(id, proposals[0]!)

      expect(retried.status).toBe(200)
      expect((await issuesOf()).map(i => i.title)).toEqual(['One', 'Boom', 'Three'])
      expect(await row(proposals[0]!)).toMatchObject({ state: 'accepted', applyError: null })
      expect(JSON.parse((await row(proposals[0]!)).applied!).items).toEqual([
        { item: 0, issueKey: `${teamKey}-1` }, { item: 1, issueKey: `${teamKey}-2` }, { item: 2, issueKey: `${teamKey}-3` }
      ])
      expect((await idea(id)).state).toBe('resolved')
    })

    it('ends edited when a failed edited accept is retried without edits, creating only the missing issues (R3-001)', async () => {
      const { id, proposals } = await seed([issues(['One', 'Boom', 'Three'])])
      await db.run(sql`CREATE TRIGGER boom BEFORE INSERT ON issues WHEN NEW.title = 'Boom' BEGIN SELECT RAISE(ABORT, 'disk on fire'); END`)
      const edits = { issues: ['One', 'Boom', 'Three'].map(title => ({ title, description: 'Mine' })) }

      expect((await accept(id, proposals[0]!, { edits })).status).toBe(409)
      expect((await issuesOf()).map(i => i.title)).toEqual(['One'])

      await db.run(sql`DROP TRIGGER boom`)
      const retried = await accept(id, proposals[0]!, {})

      expect(retried.status).toBe(200)
      expect((await issuesOf()).map(i => [i.title, i.description.startsWith('Mine')])).toEqual([['One', true], ['Boom', true], ['Three', true]])
      expect(await row(proposals[0]!)).toMatchObject({ state: 'edited', applyError: null })
      // The API still shows `applied` as the list of what was created.
      expect((await json(retried)).proposals[0]!.applied).toEqual([
        { item: 0, issueKey: `${teamKey}-1` }, { item: 1, issueKey: `${teamKey}-2` }, { item: 2, issueKey: `${teamKey}-3` }
      ])
    })
  })

  // -------------------------------------------------------------------------------------------
  describe('new_project', () => {
    it('accepts: a planned project, then a spec document "Pitch" with the pitch and the idea', async () => {
      const { id, proposals } = await seed([newProject])

      const response = await accept(id, proposals[0]!, {}, cat)

      expect(response.status).toBe(200)
      const [project] = await projectsNamed('Board')
      expect(project).toMatchObject({ status: 'planned' })
      const [pitch] = await docsOf(project!.id)
      expect(pitch).toMatchObject({ title: 'Pitch', kind: 'spec' })
      expect(await doc(pitch!.id)).toMatchObject({ body: '# Pitch\nWhy', createdBy: { id: 'cat' } })
      expect((await revisions(pitch!.id)).map(r => r.idea)).toEqual([{ id, title: 'Try htmx' }])
      expect(JSON.parse((await row(proposals[0]!)).applied!).items).toEqual([{ item: 0, projectId: project!.id }, { item: 1, documentId: pitch!.id }])
      expect((await idea(id)).state).toBe('resolved')
    })

    it('edits the pitch (state edited); a failed document keeps the proposal pending and the retry reuses the project', async () => {
      const { id, proposals } = await seed([newProject])
      await db.run(sql`CREATE TRIGGER nodoc BEFORE INSERT ON documents WHEN NEW.title = 'Pitch' BEGIN SELECT RAISE(ABORT, 'no pitches today'); END`)

      const failed = await accept(id, proposals[0]!, { edits: { pitch: 'A better pitch' } })

      expect(failed.status).toBe(409)
      expect(await json(failed)).toMatchObject({ data: { reason: 'ApplyFailed' } })
      const [project] = await projectsNamed('Board')
      expect(JSON.parse((await row(proposals[0]!)).applied!)).toEqual({ edited: true, items: [{ item: 0, projectId: project!.id }] })
      expect((await row(proposals[0]!)).state).toBe('pending')

      await db.run(sql`DROP TRIGGER nodoc`)
      // The retry repeats the edits: still an edit.
      expect((await accept(id, proposals[0]!, { edits: { pitch: 'A better pitch' } })).status).toBe(200)

      expect(await projectsNamed('Board')).toHaveLength(1)
      const [pitch] = await docsOf(project!.id)
      expect(await doc(pitch!.id)).toMatchObject({ body: 'A better pitch' })
      expect((await row(proposals[0]!)).state).toBe('edited')
    })
  })

  // -------------------------------------------------------------------------------------------
  describe('discard and resolution', () => {
    it('accepting a discard archives the idea with its reason and rejects the other pending proposals', async () => {
      const { id, proposals } = await seed([issues(['First']), discard('Out of scope'), newProject])

      const response = await accept(id, proposals[1]!)

      expect(response.status).toBe(200)
      expect(await idea(id)).toMatchObject({ state: 'archived', archivedReason: 'Out of scope' })
      expect((await row(proposals[1]!)).state).toBe('accepted')
      expect(await row(proposals[0]!)).toMatchObject({ state: 'rejected', decidedBy: 'ana' })
      expect((await row(proposals[2]!)).state).toBe('rejected')
      expect(await issuesOf()).toEqual([])
    })

    it('gives 409 IdeaAlreadyUsed for a discard after another proposal was accepted', async () => {
      const { id, proposals } = await seed([issues(['First']), discard()])
      expect((await accept(id, proposals[0]!)).status).toBe(200)

      const response = await accept(id, proposals[1]!)

      expect(response.status).toBe(409)
      expect(await json(response)).toMatchObject({ data: { reason: 'IdeaAlreadyUsed' } })
      expect((await row(proposals[1]!)).state).toBe('pending')
    })

    it('still accepts a new-round discard on a reopened idea whose earlier round had an accepted discard', async () => {
      const { id, proposals } = await seed([discard('Old reason'), discard('New reason')].map((p, i) => ({ ...p, round: i + 1, state: i === 0 ? 'accepted' as const : 'pending' as const })), { round: 2 })

      const response = await accept(id, proposals[1]!)

      expect(response.status).toBe(200)
      expect(await idea(id)).toMatchObject({ state: 'archived', archivedReason: 'New reason' })
    })

    it('does not let older rounds reach a decision: 409', async () => {
      const { id, proposals } = await seed([issues(['Old']), issues(['Now'])].map((p, i) => ({ ...p, round: i + 1 })), { round: 2 })
      expect((await accept(id, proposals[0]!)).status).toBe(409)
      expect((await reject(id, proposals[0]!)).status).toBe(409)
      expect((await row(proposals[0]!)).state).toBe('pending')
      expect(await issuesOf()).toEqual([])
    })

    it('rejects with or without a reason; the idea settles only after the last one', async () => {
      const { id, proposals } = await seed([issues(['First']), newProject])

      const first = await reject(id, proposals[0]!, { reason: ' Not now ' })
      expect(first.status).toBe(200)
      expect(await row(proposals[0]!)).toMatchObject({ state: 'rejected', rejectReason: 'Not now', decidedBy: 'ana' })
      expect((await idea(id)).state).toBe('proposed')
      expect((await json(first)).proposals.map((p: { state: string }) => p.state)).toEqual(['rejected', 'pending'])

      expect((await reject(id, proposals[1]!)).status).toBe(200)
      expect((await row(proposals[1]!)).rejectReason).toBeNull()
      expect(await issuesOf()).toEqual([])
    })

    it('resolves when an accepted proposal was not a discard, whatever else was rejected', async () => {
      const { id, proposals } = await seed([issues(['First']), discard()])
      await reject(id, proposals[1]!)
      expect((await idea(id)).state).toBe('proposed')
      await accept(id, proposals[0]!)
      expect(await idea(id)).toMatchObject({ state: 'resolved', archivedReason: null })
    })

    it('archives with "All proposals rejected" when every proposal was rejected, a rejected discard included', async () => {
      const { id, proposals } = await seed([issues(['First']), discard()])
      await reject(id, proposals[0]!)
      await reject(id, proposals[1]!, { reason: 'Not that either' })
      expect(await idea(id)).toMatchObject({ state: 'archived', archivedReason: 'All proposals rejected' })
    })

    it('completes the idea\'s open evaluation session once it settles; not before', async () => {
      const { id, proposals, sessionId } = await seed([issues(['First']), newProject], { session: 'active' })
      await reject(id, proposals[0]!)
      expect(await sessionState(sessionId!)).toBe('active')
      await reject(id, proposals[1]!)
      expect(await sessionState(sessionId!)).toBe('complete')
    })

    it('leaves a session that is already final alone (deciding after a revoke) and still settles the idea', async () => {
      const { id, proposals, sessionId } = await seed([issues(['First'])], { session: 'error' })
      const response = await accept(id, proposals[0]!)
      expect(response.status).toBe(200)
      expect(await sessionState(sessionId!)).toBe('error')
      expect((await idea(id)).state).toBe('resolved')
    })

    it('completes a session that awaits input', async () => {
      const { id, proposals, sessionId } = await seed([newProject], { session: 'awaitingInput' })
      expect((await accept(id, proposals[0]!)).status).toBe(200)
      expect(await sessionState(sessionId!)).toBe('complete')
    })
  })

  // -------------------------------------------------------------------------------------------
  describe('recovering a resolution that did not happen (R4-001)', () => {
    const decideDirectly = (ids: string[], states: ('accepted' | 'rejected')[]) =>
      Promise.all(ids.map((pid, i) => db.update(ideaProposals).set({ state: states[i]!, decidedBy: 'ana', decidedAt: Date.now() }).where(eq(ideaProposals.id, pid))))

    it('has the retry job resolve or archive a proposed idea with no pending proposal left, completing its session', async () => {
      const used = await seed([issues(['First']), discard()], { session: 'active' })
      const unused = await seed([issues(['First']), discard()], { session: 'awaitingInput' })
      const waiting = await seed([issues(['First']), discard()], { session: 'active' })
      await decideDirectly(used.proposals, ['accepted', 'rejected'])
      await decideDirectly(unused.proposals, ['rejected', 'rejected'])
      await decideDirectly([waiting.proposals[0]!], ['rejected'])
      announced = []

      await runJob()

      expect(await idea(used.id)).toMatchObject({ state: 'resolved' })
      expect(await idea(unused.id)).toMatchObject({ state: 'archived', archivedReason: 'All proposals rejected' })
      expect(await sessionState(used.sessionId!)).toBe('complete')
      expect(await sessionState(unused.sessionId!)).toBe('complete')
      expect(announced).toContainEqual(expect.objectContaining({ scope: 'ideas', ideaId: used.id }))
      // One proposal is still pending: nothing to resolve.
      expect(await idea(waiting.id)).toMatchObject({ state: 'proposed' })
      expect(await sessionState(waiting.sessionId!)).toBe('active')
    })

    it('archives with the accepted discard\'s reason, and does nothing twice', async () => {
      const { id, proposals } = await seed([issues(['First']), discard('Out of scope')])
      await decideDirectly(proposals, ['rejected', 'accepted'])

      await runJob()
      await runJob()

      expect(await idea(id)).toMatchObject({ state: 'archived', archivedReason: 'Out of scope' })
    })

    it('leaves an idea alone while a decision on it is being applied', async () => {
      const { id, proposals } = await seed([issues(['First'])])
      const held = holdNextBatch()
      const deciding = accept(id, proposals[0]!)
      await held.reached
      await runJob()
      expect((await idea(id)).state).toBe('proposed')
      held.release()
      expect((await deciding).status).toBe(200)
      expect((await idea(id)).state).toBe('resolved')
    })
  })

  // -------------------------------------------------------------------------------------------
  describe('refusals', () => {
    it('answers 409 ProposalRevising to accept and reject while the evaluation session runs, changing nothing', async () => {
      const { id, proposals } = await seed([issues(['First']), newProject], { session: 'running' })

      for (const response of [await accept(id, proposals[0]!), await reject(id, proposals[1]!)]) {
        expect(response.status).toBe(409)
        expect(await json(response)).toMatchObject({ data: { reason: 'ProposalRevising' } })
      }
      expect(await issuesOf()).toEqual([])
      expect((await db.select().from(ideaProposals).where(and(eq(ideaProposals.ideaId, id), eq(ideaProposals.state, 'pending'))))).toHaveLength(2)
      expect((await idea(id)).state).toBe('proposed')
    })

    it('refuses a proposal that was decided already, and one that does not exist', async () => {
      const { id, proposals } = await seed([issues(['First']), newProject])
      expect((await reject(id, proposals[0]!)).status).toBe(200)
      expect(await json(await accept(id, proposals[0]!))).toMatchObject({ data: { reason: 'ProposalDecided' } })
      expect(await json(await reject(id, proposals[0]!))).toMatchObject({ data: { reason: 'ProposalDecided' } })
      expect((await accept(id, 'missing')).status).toBe(404)
      expect((await accept('missing', proposals[1]!)).status).toBe(404)
    })

    it('gives a plain member 403, and a stranger 404, changing nothing', async () => {
      const { id, proposals } = await seed([issues(['First'])])
      expect((await accept(id, proposals[0]!, {}, mia)).status).toBe(403)
      expect((await reject(id, proposals[0]!, {}, mia)).status).toBe(403)
      expect((await accept(id, proposals[0]!, {}, eve)).status).toBe(404)
      expect((await reject(id, proposals[0]!, { reason: 'x'.repeat(501) })).status).toBe(400)
      expect((await row(proposals[0]!)).state).toBe('pending')
      expect(await issuesOf()).toEqual([])
    })

    it('applies a proposal once when two accepts race: the second is refused', async () => {
      const { id, proposals } = await seed([issues(['First', 'Second'])])

      const statuses = (await Promise.all([accept(id, proposals[0]!), accept(id, proposals[0]!)])).map(r => r.status).sort()

      expect(statuses).toEqual([200, 409])
      expect((await issuesOf()).map(i => i.title)).toEqual(['First', 'Second'])
    })

    it('refuses a second decision on the same idea while one is being applied, even on another proposal: 409 ProposalDeciding (R4-002)', async () => {
      const { id, proposals } = await seed([issues(['First']), discard(), newProject])
      const held = holdNextBatch()
      const first = accept(id, proposals[0]!)
      await held.reached

      const discarding = await accept(id, proposals[1]!)
      const rejecting = await reject(id, proposals[2]!)

      for (const response of [discarding, rejecting]) {
        expect(response.status).toBe(409)
        expect(await json(response)).toMatchObject({ data: { reason: 'ProposalDeciding' } })
      }
      held.release()
      expect((await first).status).toBe(200)
      expect((await issuesOf()).map(i => i.title)).toEqual(['First'])
      expect(await idea(id)).toMatchObject({ state: 'proposed', archivedReason: null })
      expect([(await row(proposals[1]!)).state, (await row(proposals[2]!)).state]).toEqual(['pending', 'pending'])
    })

    it('lets decisions on different ideas run at the same time', async () => {
      const one = await seed([issues(['First'])])
      const other = await seed([newProject])
      const held = holdNextBatch()
      const first = accept(one.id, one.proposals[0]!)
      await held.reached

      expect((await reject(other.id, other.proposals[0]!)).status).toBe(200)
      held.release()
      expect((await first).status).toBe(200)
    })

    it('lets an admin decide', async () => {
      const { id, proposals } = await seed([issues(['First'])])
      expect((await accept(id, proposals[0]!, {}, cat)).status).toBe(200)
    })
  })
})
