import { beforeEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { documents } from '#layers/docs/server/db/schema'
import { teams } from '#layers/workspace/server/db/schema'
import { issues } from '#layers/issues/server/db/schema'
import { boardsWorld } from '../usecases/fixture'
import type { BoardsWorld } from '../usecases/fixture'
import { REF, seedRefTargets } from '../usecases/ref-fixture'
import { createRefRepository } from './ref-resolver'

// Phase 2 S1, S2, D3, D16: what ref cards point at, resolved and searched for one viewer.

let w: BoardsWorld
const refs = () => createRefRepository(w.db)

beforeEach(async () => {
  w = await boardsWorld()
  await seedRefTargets(w.db, w.acme.id, w.evil.id)
})

describe('resolve (S1)', () => {
  it('answers each target in order: an issue with its identifier and state, a document with its kind, an idea with its state', async () => {
    expect(await refs().resolve(w.acme.id, 'mia', [
      { kind: 'idea', targetId: REF.idea },
      { kind: 'issue', targetId: REF.issue },
      { kind: 'doc', targetId: REF.doc }
    ])).toEqual([
      { kind: 'idea', targetId: REF.idea, found: true, label: 'Passkeys for login', detail: 'new' },
      { kind: 'issue', targetId: REF.issue, found: true, label: 'ENG-1 Fix login', detail: 'Todo' },
      { kind: 'doc', targetId: REF.doc, found: true, label: 'Login spec', detail: 'spec' }
    ])
  })

  it('answers missing for a trashed issue, a deleted document and another workspace\'s items', async () => {
    await w.db.delete(documents).where(eq(documents.id, REF.doc))
    const missing = [
      { kind: 'issue' as const, targetId: REF.trashedIssue },
      { kind: 'doc' as const, targetId: REF.doc },
      { kind: 'issue' as const, targetId: REF.evilIssue },
      { kind: 'doc' as const, targetId: REF.evilDoc },
      { kind: 'idea' as const, targetId: REF.evilIdea },
      { kind: 'idea' as const, targetId: 'nope' }
    ]
    expect(await refs().resolve(w.acme.id, 'mia', missing)).toEqual(missing.map(t => ({ ...t, found: false })))
  })

  it('answers an issue of a team the viewer is not in as missing (D16)', async () => {
    expect(await refs().resolve(w.acme.id, 'zed', [{ kind: 'issue', targetId: REF.issue }])).toEqual([{ kind: 'issue', targetId: REF.issue, found: false }])
    expect(await refs().resolve(w.acme.id, 'zed', [{ kind: 'issue', targetId: REF.otherTeamIssue }])).toMatchObject([{ found: true, label: 'OPS-1 Rotate keys' }])
  })
})

describe('exists (D2, D16)', () => {
  it('holds for live and trashed issues of the actor\'s teams, and documents and ideas of the workspace', async () => {
    expect(await refs().exists(w.acme.id, 'mia', 'issue', REF.issue)).toBe(true)
    expect(await refs().exists(w.acme.id, 'mia', 'issue', REF.trashedIssue)).toBe(true)
    expect(await refs().exists(w.acme.id, 'mia', 'doc', REF.doc)).toBe(true)
    expect(await refs().exists(w.acme.id, 'mia', 'idea', REF.idea)).toBe(true)
  })

  it('fails for another team\'s issue, another workspace\'s items and unknown ids', async () => {
    expect(await refs().exists(w.acme.id, 'mia', 'issue', REF.otherTeamIssue)).toBe(false)
    expect(await refs().exists(w.acme.id, 'mia', 'issue', REF.evilIssue)).toBe(false)
    expect(await refs().exists(w.acme.id, 'mia', 'doc', REF.evilDoc)).toBe(false)
    expect(await refs().exists(w.acme.id, 'mia', 'idea', REF.evilIdea)).toBe(false)
    expect(await refs().exists(w.acme.id, 'mia', 'doc', '')).toBe(false)
  })
})

describe('search (S2)', () => {
  it('finds issues first (by title or identifier), then documents, then ideas, never another workspace\'s', async () => {
    expect(await refs().search(w.acme.id, 'mia', 'login', 20)).toEqual([
      { kind: 'issue', id: REF.issue, label: 'ENG-1 Fix login', detail: 'Todo' },
      { kind: 'doc', id: REF.doc, label: 'Login spec', detail: 'spec' },
      { kind: 'idea', id: REF.idea, label: 'Passkeys for login', detail: 'new' }
    ])
    expect((await refs().search(w.acme.id, 'mia', 'eng-1', 20)).map(hit => hit.id)).toEqual([REF.issue])
  })

  it('leaves out trashed issues and issues of teams the viewer is not in, keeps archived teams\' issues', async () => {
    expect(await refs().search(w.acme.id, 'mia', 'crash', 20)).toEqual([])
    expect(await refs().search(w.acme.id, 'mia', 'rotate', 20)).toEqual([])
    expect(await refs().search(w.acme.id, 'zed', 'login', 20)).toEqual([
      { kind: 'doc', id: REF.doc, label: 'Login spec', detail: 'spec' },
      { kind: 'idea', id: REF.idea, label: 'Passkeys for login', detail: 'new' }
    ])
    await w.db.update(teams).set({ archivedAt: new Date(1) }).where(eq(teams.id, 't-eng'))
    expect((await refs().search(w.acme.id, 'mia', 'fix', 20)).map(hit => hit.id)).toEqual([REF.issue])
  })

  it('keeps room for documents and ideas when many issues match (review R3-002)', async () => {
    await w.db.insert(issues).values(Array.from({ length: 25 }, (_, i) => ({ id: `many-${i}`, teamId: 't-eng', number: 100 + i, title: `Login bug ${i}`, stateId: 's-eng', creatorId: 'ana' })))
    const hits = await refs().search(w.acme.id, 'mia', 'login', 20)
    expect(hits).toHaveLength(20)
    expect(hits.map(hit => hit.kind)).toEqual([...Array(18).fill('issue'), 'doc', 'idea'])
  })

  it('answers at most `limit`', async () => {
    expect(await refs().search(w.acme.id, 'mia', 'login', 2)).toHaveLength(2)
  })
})
