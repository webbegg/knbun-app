import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Effect } from 'effect'
import { eq, sql } from 'drizzle-orm'
import { createTestDb } from '#layers/core/server/db/testing'
import type { Db } from '#layers/core/server/db/client'
import { callApi, makeTestApp } from '#layers/core/server/testing'
import type { App } from '#layers/core/server/app'
import type { User } from '#layers/auth/shared/session'
import { users } from '#layers/auth/server/db/schema'
import { workspaceMembers } from '#layers/workspace/server/db/schema'
import { ideaProposals, ideas } from '../db/schema'
import { liveUpdatesOn } from '#layers/core/server/realtime/live-updates'
import { Docs } from '#layers/docs/server/domain/ports'
import { DISCARDED_REASON } from './decide'
import { keepGuidance } from './keep-guidance'

// Corrections become guidance, by consent (M4 S10): nothing is kept without the person's call.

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

interface Json { documentId: string, created: boolean, statusMessage: string, data: { reason: string } }
type Seed = { kind: 'enrich_project' | 'create_issues' | 'new_project' | 'discard', state: 'accepted' | 'edited' | 'rejected' | 'pending', rejectReason?: string | null }

describe('keeping a correction as guidance (S10)', () => {
  let db: Db
  let app: App
  let workspaceId: string
  let teamKey: string
  let projectId: string
  let otherProjectId: string

  const api = (method: string, path: string, body?: object, as = ana) => callApi(app, method, `/api/workspaces/acme${path}`, { as, body })
  /** Keeps several at once, as concurrent fibers of the app (their reads and writes interleave). */
  const keepTogether = (calls: { id: string, proposalId: string, scope: 'project' | 'workspace', text: string }[]) =>
    app.runtime.runPromise(Effect.all(
      calls.map(c => Effect.result(keepGuidance(ana.id, 'acme', c.id, c.proposalId, { scope: c.scope, text: c.text }))),
      { concurrency: 'unbounded' }
    ).pipe(Effect.provide(liveUpdatesOn(null))) as never) as Promise<{ _tag: 'Success' | 'Failure', success?: { documentId: string, created: boolean }, failure?: unknown }[]>
  const json = async (response: Response) => (await response.json()) as Json
  const keep = (ideaId: string, proposalId: string, body: object, as = ana) => api('POST', `/ideas/${ideaId}/proposals/${proposalId}/keep`, body, as)
  const guidanceDocs = async (project: string | null) => (await (await api('GET', `/docs?kind=guidance${project === null ? '' : `&projectId=${project}`}`)).json() as { id: string, title: string, projectId: string | null }[])
    .filter(d => d.projectId === project)
  const doc = async (id: string) => (await (await api('GET', `/docs/${id}`)).json()) as { id: string, title: string, kind: string, body: string, projectId: string | null, version: number, createdBy: { id: string } }
  const revisions = async (id: string) => (await (await api('GET', `/docs/${id}/revisions`)).json()) as { id: string, idea: { id: string, title: string } | null }[]

  /** An idea with one proposal of the given kind and state; `project` is where the payload points. */
  async function seed({ kind, state, rejectReason = null }: Seed, project = projectId) {
    const id = crypto.randomUUID()
    const proposalId = crypto.randomUUID()
    const now = Date.now()
    await db.insert(ideas).values({ id, workspaceId, createdBy: 'mia', clientKey: crypto.randomUUID(), title: 'Try htmx', note: 'Try htmx', state: 'resolved', round: 1, createdAt: new Date(now), updatedAt: new Date(now) })
    const payloads = {
      enrich_project: { projectId: project, documents: [{ documentId: null, title: 'Notes', kind: 'note', body: 'x', baseVersion: null }] },
      create_issues: { projectId: project, teamKey, issues: [{ title: 'First', description: '' }] },
      new_project: { name: 'Board', description: 'A board', pitch: 'Why' },
      discard: { reason: 'Out of scope' }
    }
    await db.insert(ideaProposals).values({
      id: proposalId, ideaId: id, round: 1, kind, state, why: 'Because', changes: JSON.stringify(['A change']), axes: JSON.stringify(axes),
      payload: JSON.stringify(payloads[kind]), rejectReason, decidedBy: state === 'pending' ? null : 'ana', decidedAt: state === 'pending' ? null : now, createdAt: new Date(now)
    })
    return { id, proposalId }
  }

  beforeEach(async () => {
    db = await createTestDb()
    await db.insert(users).values([ana, mia, cat, eve].map(u => ({ ...u, passwordHash: 'x', emailVerifiedAt: new Date() })))
    app = makeTestApp(db)
    const created = await (await callApi(app, 'POST', '/api/workspaces', { as: ana, body: { name: 'Acme' } })).json()
    workspaceId = created.workspace.id
    teamKey = created.team.key
    await callApi(app, 'POST', '/api/workspaces', { as: eve, body: { name: 'Evil' } })
    await db.insert(workspaceMembers).values([{ workspaceId, userId: mia.id, role: 'member' }, { workspaceId, userId: cat.id, role: 'admin' }])
    projectId = (await (await api('POST', '/projects', { name: 'Launch' })).json()).id
    otherProjectId = (await (await api('POST', '/projects', { name: 'Other' })).json()).id
  })
  afterEach(() => app.dispose())

  it('creates a project "Guidance" document with the line, its revision citing the idea', async () => {
    const { id, proposalId } = await seed({ kind: 'enrich_project', state: 'edited' })

    const response = await keep(id, proposalId, { scope: 'project', text: 'Keep specs under a page' }, cat)

    expect(response.status).toBe(200)
    const kept = await json(response)
    expect(kept.created).toBe(true)
    expect(await doc(kept.documentId)).toMatchObject({ title: 'Guidance', kind: 'guidance', body: '- Keep specs under a page', projectId, createdBy: { id: 'cat' } })
    expect(await revisions(kept.documentId)).toEqual([expect.objectContaining({ idea: { id, title: 'Try htmx' } })])
    expect(await guidanceDocs(null)).toEqual([])
  })

  it('appends "- <text>" to the oldest guidance document of the scope, as a new revision citing the idea', async () => {
    const newer = (await (await api('POST', '/docs', { title: 'Newer rules', kind: 'guidance', body: 'Not here', projectId })).json()).id
    const oldest = (await (await api('POST', '/docs', { title: 'House rules', kind: 'guidance', body: 'Be brief', projectId })).json()).id
    // The creation order decides, not the titles or ids: make `oldest` the earlier one.
    await db.run(sql`UPDATE documents SET created_at = created_at - 100000 WHERE id = ${oldest}`)
    const { id, proposalId } = await seed({ kind: 'create_issues', state: 'rejected', rejectReason: 'Too many issues' })

    const response = await keep(id, proposalId, { scope: 'project', text: 'Prefer three issues at most' })

    expect(response.status).toBe(200)
    expect(await json(response)).toMatchObject({ documentId: oldest, created: false })
    expect(await doc(oldest)).toMatchObject({ body: 'Be brief\n- Prefer three issues at most', version: 2 })
    expect(await doc(newer)).toMatchObject({ body: 'Not here', version: 1 })
    expect((await revisions(oldest))[0]).toMatchObject({ idea: { id, title: 'Try htmx' } })
    expect(await guidanceDocs(projectId)).toHaveLength(2)
  })

  it('appends again to the same document, and starts the body when it is empty', async () => {
    const empty = (await (await api('POST', '/docs', { title: 'Rules', kind: 'guidance', body: '', projectId })).json()).id
    const { id, proposalId } = await seed({ kind: 'enrich_project', state: 'edited' })

    await keep(id, proposalId, { scope: 'project', text: 'First' })
    await keep(id, proposalId, { scope: 'project', text: 'Second' })

    expect((await doc(empty)).body).toBe('- First\n- Second')
  })

  it('is idempotent: keeping the same text again adds no second line and no revision (R4-002)', async () => {
    const guidance = (await (await api('POST', '/docs', { title: 'Rules', kind: 'guidance', body: 'Be brief', projectId })).json()).id
    const { id, proposalId } = await seed({ kind: 'enrich_project', state: 'edited' })

    const first = await json(await keep(id, proposalId, { scope: 'project', text: 'Prefer small' }))
    const second = await keep(id, proposalId, { scope: 'project', text: ' Prefer small ' })

    expect(second.status).toBe(200)
    expect(await json(second)).toMatchObject({ documentId: guidance, created: false })
    expect(first).toMatchObject({ documentId: guidance })
    expect(await doc(guidance)).toMatchObject({ body: 'Be brief\n- Prefer small', version: 2 })
  })

  it('answers two concurrent keeps of the same text with one line, not a 409 (R4-002)', async () => {
    const guidance = (await (await api('POST', '/docs', { title: 'Rules', kind: 'guidance', body: 'Be brief', projectId })).json()).id
    const { id, proposalId } = await seed({ kind: 'enrich_project', state: 'edited' })

    const results = await keepTogether([1, 2].map(() => ({ id, proposalId, scope: 'project' as const, text: 'Prefer small' })))

    expect(results.map(r => r._tag), JSON.stringify(results)).toEqual(['Success', 'Success'])
    expect((await doc(guidance)).body).toBe('Be brief\n- Prefer small')
  })

  it('retries once after a version conflict, so two concurrent keeps of different lines both land (R4-002)', async () => {
    const guidance = (await (await api('POST', '/docs', { title: 'Rules', kind: 'guidance', body: 'Be brief', projectId })).json()).id
    const one = await seed({ kind: 'enrich_project', state: 'edited' })
    const two = await seed({ kind: 'enrich_project', state: 'edited' })

    const results = await keepTogether([
      { id: one.id, proposalId: one.proposalId, scope: 'project', text: 'First' },
      { id: two.id, proposalId: two.proposalId, scope: 'project', text: 'Second' }
    ])

    expect(results.map(r => r._tag), JSON.stringify(results)).toEqual(['Success', 'Success'])
    expect((await doc(guidance)).body.split('\n').sort()).toEqual(['- First', '- Second', 'Be brief'])
  })

  it('writes to the oldest document when two concurrent keeps both create "Guidance" (R4-002)', async () => {
    const one = await seed({ kind: 'enrich_project', state: 'edited' })
    const two = await seed({ kind: 'enrich_project', state: 'edited' })

    const results = await keepTogether([
      { id: one.id, proposalId: one.proposalId, scope: 'workspace', text: 'First' },
      { id: two.id, proposalId: two.proposalId, scope: 'workspace', text: 'Second' }
    ])

    expect(results.map(r => r._tag), JSON.stringify(results)).toEqual(['Success', 'Success'])
    const docs = await guidanceDocs(null)
    expect(docs).toHaveLength(1)
    expect((await doc(docs[0]!.id)).body.split('\n').sort()).toEqual(['- First', '- Second'])
    expect(results.map(r => r.success?.documentId)).toEqual([docs[0]!.id, docs[0]!.id])
  })

  it('keeps three concurrent keeps of different lines in one document, all succeeding (R4-002, round 2)', async () => {
    const guidance = (await (await api('POST', '/docs', { title: 'Rules', kind: 'guidance', body: 'Be brief', projectId })).json()).id
    const seeds = await Promise.all([1, 2, 3].map(() => seed({ kind: 'enrich_project', state: 'edited' })))

    const results = await keepTogether(seeds.map((s, i) => ({ id: s.id, proposalId: s.proposalId, scope: 'project' as const, text: `Line ${i + 1}` })))

    expect(results.map(r => r._tag), JSON.stringify(results)).toEqual(['Success', 'Success', 'Success'])
    expect((await doc(guidance)).body.split('\n').sort()).toEqual(['- Line 1', '- Line 2', '- Line 3', 'Be brief'])
    expect(await guidanceDocs(projectId)).toHaveLength(1)
  })

  it('makes one document out of three concurrent keeps that would each create "Guidance", with all three lines (R4-002, round 2)', async () => {
    const seeds = await Promise.all([1, 2, 3].map(() => seed({ kind: 'enrich_project', state: 'edited' })))

    const results = await keepTogether(seeds.map((s, i) => ({ id: s.id, proposalId: s.proposalId, scope: 'workspace' as const, text: `Line ${i + 1}` })))

    expect(results.map(r => r._tag), JSON.stringify(results)).toEqual(['Success', 'Success', 'Success'])
    const docs = await guidanceDocs(null)
    expect(docs).toHaveLength(1)
    expect((await doc(docs[0]!.id)).body.split('\n').sort()).toEqual(['- Line 1', '- Line 2', '- Line 3'])
    expect(results.filter(r => r.success?.created).length).toBe(1)
  })

  /**
   * Keeps once while the next `times` document writes find the version moved on, as a person's
   * edit between the keep's read and its write would (the write is guarded by the version).
   */
  const keepAmid = (outside: { documentId: string, times: number }, c: { id: string, proposalId: string, text: string }) =>
    app.runtime.runPromise(Effect.gen(function* () {
      const docs = yield* Docs
      let left = outside.times
      const bumped = new Proxy(docs, {
        get: (target, method) => method !== 'update'
          ? target[method as keyof typeof target]
          : (...args: Parameters<typeof target.update>) => Effect.suspend(() => left-- > 0
              ? Effect.promise(() => db.run(sql`UPDATE documents SET version = version + 1, body = body || char(10) || ${`Outside ${outside.times - left}`} WHERE id = ${outside.documentId}`))
                  .pipe(Effect.andThen(target.update(...args)))
              : target.update(...args))
      })
      return yield* Effect.result(keepGuidance(ana.id, 'acme', c.id, c.proposalId, { scope: 'project', text: c.text }).pipe(Effect.provideService(Docs, bumped)))
    }).pipe(Effect.provide(liveUpdatesOn(null))) as never) as Promise<{ _tag: 'Success' | 'Failure' }>

  it('retries a version conflict, re-reading each time, up to 3 times: a person editing the document meanwhile loses nothing (R4-002, round 2)', async () => {
    const guidance = (await (await api('POST', '/docs', { title: 'Rules', kind: 'guidance', body: 'Be brief', projectId })).json()).id
    const { id, proposalId } = await seed({ kind: 'enrich_project', state: 'edited' })

    const result = await keepAmid({ documentId: guidance, times: 3 }, { id, proposalId, text: 'Prefer small' })

    expect(result._tag).toBe('Success')
    expect((await doc(guidance)).body).toBe('Be brief\nOutside 1\nOutside 2\nOutside 3\n- Prefer small')
  })

  it('gives up with the 409 after 3 retries (R4-002, round 2)', async () => {
    const guidance = (await (await api('POST', '/docs', { title: 'Rules', kind: 'guidance', body: 'Be brief', projectId })).json()).id
    const { id, proposalId } = await seed({ kind: 'enrich_project', state: 'edited' })

    const result = await keepAmid({ documentId: guidance, times: 4 }, { id, proposalId, text: 'Prefer small' })

    expect(result._tag).toBe('Failure')
    expect((await doc(guidance)).body).not.toContain('Prefer small')
  })

  it('releases the per-workspace keep lock when a keep fails or is interrupted inside it (round-2 re-review R4-002)', async () => {
    const guidance = (await (await api('POST', '/docs', { title: 'Rules', kind: 'guidance', body: 'Be brief', projectId })).json()).id
    const seeds = await Promise.all([1, 2, 3].map(() => seed({ kind: 'enrich_project', state: 'edited' })))
    const withUpdate = (update: () => Effect.Effect<never>, c: { id: string, proposalId: string }) =>
      app.runtime.runPromise(Effect.gen(function* () {
        const docs = yield* Docs
        const broken = new Proxy(docs, { get: (target, method) => method !== 'update' ? target[method as keyof typeof target] : update })
        return yield* Effect.exit(keepGuidance(ana.id, 'acme', c.id, c.proposalId, { scope: 'project', text: 'Never lands' }).pipe(Effect.provideService(Docs, broken), Effect.timeout('50 millis')))
      }).pipe(Effect.provide(liveUpdatesOn(null))) as never) as Promise<{ _tag: 'Success' | 'Failure' }>

    // A defect inside the lock, then a write that never answers and is interrupted by the timeout.
    expect((await withUpdate(() => Effect.die(new Error('disk full')), seeds[0]!))._tag).toBe('Failure')
    expect((await withUpdate(() => Effect.never, seeds[1]!))._tag).toBe('Failure')

    const after = await keep(seeds[2]!.id, seeds[2]!.proposalId, { scope: 'project', text: 'Still keeps' })
    expect(after.status).toBe(200)
    expect((await doc(guidance)).body).toBe('Be brief\n- Still keeps')
  }, 5000)

  it('keeps for the workspace: a workspace-level Guidance document, created or appended to', async () => {
    const { id, proposalId } = await seed({ kind: 'discard', state: 'rejected', rejectReason: 'I want to look at these anyway' })

    const created = await json(await keep(id, proposalId, { scope: 'workspace', text: 'Never discard talks' }))
    expect(created.created).toBe(true)
    expect(await doc(created.documentId)).toMatchObject({ title: 'Guidance', kind: 'guidance', projectId: null, body: '- Never discard talks' })
    expect((await revisions(created.documentId))[0]).toMatchObject({ idea: { id, title: 'Try htmx' } })

    const appended = await json(await keep(id, proposalId, { scope: 'workspace', text: 'Ask first' }))
    expect(appended).toMatchObject({ documentId: created.documentId, created: false })
    expect((await doc(created.documentId)).body).toBe('- Never discard talks\n- Ask first')
    expect(await guidanceDocs(null)).toHaveLength(1)
    expect(await guidanceDocs(projectId)).toEqual([])
  })

  it('keeps into the proposal\'s own project, not another', async () => {
    const other = (await (await api('POST', '/docs', { title: 'Other rules', kind: 'guidance', body: 'x', projectId: otherProjectId })).json()).id
    const { id, proposalId } = await seed({ kind: 'enrich_project', state: 'edited' })

    const kept = await json(await keep(id, proposalId, { scope: 'project', text: 'Here only' }))

    expect(kept.documentId).not.toBe(other)
    expect((await doc(other)).body).toBe('x')
    expect(await doc(kept.documentId)).toMatchObject({ projectId })
  })

  it('refuses project scope for a new_project or discard proposal: 400, nothing written', async () => {
    for (const kind of ['new_project', 'discard'] as const) {
      const { id, proposalId } = await seed({ kind, state: 'rejected', rejectReason: 'No' })
      expect((await keep(id, proposalId, { scope: 'project', text: 'x' })).status, kind).toBe(400)
    }
    expect(await guidanceDocs(null)).toEqual([])
    expect(await guidanceDocs(projectId)).toEqual([])
  })

  it('refuses a proposal that was accepted unedited, one rejected without a reason, and a pending one: 409 NotKeepable', async () => {
    const cases: Seed[] = [
      { kind: 'create_issues', state: 'accepted' },
      { kind: 'create_issues', state: 'rejected', rejectReason: null },
      { kind: 'create_issues', state: 'rejected', rejectReason: '' },
      { kind: 'create_issues', state: 'pending' },
      // A sibling rejected automatically by an accepted discard was not a person's correction.
      { kind: 'create_issues', state: 'rejected', rejectReason: DISCARDED_REASON }
    ]
    for (const c of cases) {
      const { id, proposalId } = await seed(c)
      const response = await keep(id, proposalId, { scope: 'workspace', text: 'x' })
      expect(response.status, JSON.stringify(c)).toBe(409)
      expect(await json(response)).toMatchObject({ data: { reason: 'NotKeepable' } })
    }
    expect(await guidanceDocs(null)).toEqual([])
  })

  it('validates the line (1 to 500 characters) and the scope: 400', async () => {
    const { id, proposalId } = await seed({ kind: 'create_issues', state: 'edited' })
    for (const body of [{ scope: 'workspace', text: '' }, { scope: 'workspace', text: '   ' }, { scope: 'workspace', text: 'x'.repeat(501) }, { scope: 'team', text: 'x' }, { text: 'x' }, { scope: 'workspace' }]) {
      expect((await keep(id, proposalId, body)).status, JSON.stringify(body).slice(0, 40)).toBe(400)
    }
    expect((await keep(id, proposalId, { scope: 'workspace', text: 'x'.repeat(500) })).status).toBe(200)
  })

  it('gives a plain member 403 and a stranger 404, writing nothing; a missing proposal or idea is 404', async () => {
    const { id, proposalId } = await seed({ kind: 'create_issues', state: 'edited' })
    expect((await keep(id, proposalId, { scope: 'workspace', text: 'x' }, mia)).status).toBe(403)
    expect((await keep(id, proposalId, { scope: 'workspace', text: 'x' }, eve)).status).toBe(404)
    expect((await keep(id, 'missing', { scope: 'workspace', text: 'x' })).status).toBe(404)
    expect((await keep('missing', proposalId, { scope: 'workspace', text: 'x' })).status).toBe(404)
    expect(await guidanceDocs(null)).toEqual([])
    expect(await db.select().from(ideaProposals).where(eq(ideaProposals.id, proposalId))).toHaveLength(1)
  })
})
