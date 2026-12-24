import { beforeEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { issues } from '#layers/issues/server/db/schema'
import { newCard } from '../../shared/defaults'
import type { CardId } from '../../shared/ids'
import type { RefKind } from '../../shared/card'
import { boardsWorld } from './fixture'
import type { BoardsWorld } from './fixture'
import { REF, seedRefTargets } from './ref-fixture'
import { resolveRefs, searchRefTargets } from './testing'

// Phase 2 S1, D2, D16: ref cards point only at what the actor may see in the workspace.

let w: BoardsWorld
let top: CardId

beforeEach(async () => {
  w = await boardsWorld()
  await seedRefTargets(w.db, w.acme.id, w.evil.id)
  top = await w.board('mia')
})

const ref = (kind: RefKind, targetId: string) => newCard('ref', { boardId: top, content: { kind, targetId } })

describe('creating a ref (S1, D2)', () => {
  it.each([['issue', REF.issue], ['issue', REF.trashedIssue], ['doc', REF.doc], ['idea', REF.idea]] as const)('points at a %s of the workspace', async (kind, targetId) => {
    const card = ref(kind, targetId)
    await w.ops('mia', 'acme', [{ _tag: 'create', card }])
    expect((await w.get(card.id)).content).toEqual({ kind, targetId })
  })

  it.each([
    ['another workspace\'s issue', 'issue', REF.evilIssue],
    ['another workspace\'s document', 'doc', REF.evilDoc],
    ['another workspace\'s idea', 'idea', REF.evilIdea],
    ['an empty target', 'issue', ''],
    ['an issue of a team the actor is not in', 'issue', REF.otherTeamIssue]
  ] as const)('refuses %s with InvalidOp and writes nothing', async (_, kind, targetId) => {
    const before = await w.snapshot()
    await expect(w.ops('mia', 'acme', [{ _tag: 'create', card: ref(kind, targetId) }])).rejects.toMatchObject({ _tag: 'InvalidOp' })
    expect(await w.snapshot()).toEqual(before)
  })
})

describe('changing a ref (D2)', () => {
  it('checks a new target, not an unchanged one', async () => {
    const card = ref('issue', REF.issue)
    await w.ops('mia', 'acme', [{ _tag: 'create', card }])

    await expect(w.ops('mia', 'acme', [{ _tag: 'update', id: card.id, rev: 1, set: { content: { kind: 'issue', targetId: REF.evilIssue } } }])).rejects.toMatchObject({ _tag: 'InvalidOp' })
    await w.ops('mia', 'acme', [{ _tag: 'update', id: card.id, rev: 1, set: { content: { kind: 'doc', targetId: REF.doc } } }])
    expect((await w.get(card.id)).content).toEqual({ kind: 'doc', targetId: REF.doc })
  })

  it('moves, resizes and recolors a ref whose target is gone', async () => {
    const card = ref('issue', REF.issue)
    await w.ops('mia', 'acme', [{ _tag: 'create', card }])
    await w.db.delete(issues).where(eq(issues.id, REF.issue))
    const other = await w.board('mia')

    await w.ops('mia', 'acme', [{ _tag: 'update', id: card.id, rev: 1, set: { x: 50, w: 300, color: '#ef4444' } }])
    await w.ops('mia', 'acme', [{ _tag: 'update', id: card.id, rev: 2, set: { content: { kind: 'issue', targetId: REF.issue } } }])
    await w.ops('mia', 'acme', [{ _tag: 'move', id: card.id, rev: 3, to: { boardId: other, columnId: null } }])
    expect(await w.get(card.id)).toMatchObject({ boardId: other, x: 50, rev: 4 })
  })

  it('lets a member outside the issue\'s team move it', async () => {
    const card = ref('issue', REF.issue)
    await w.ops('mia', 'acme', [{ _tag: 'create', card }])
    await w.ops('zed', 'acme', [{ _tag: 'update', id: card.id, rev: 1, set: { x: 9 } }, { _tag: 'move', id: card.id, rev: 1, to: { boardId: top, columnId: null, x: 10, y: 10 } }])
    expect(await w.get(card.id)).toMatchObject({ x: 10, rev: 2 })
  })
})

describe('resolving and searching through the use-cases (S2)', () => {
  it('answers members only, as the viewer sees it', async () => {
    const targets = [{ kind: 'issue' as const, targetId: REF.issue }]
    expect(await resolveRefs(w.deps, 'mia', 'acme', targets)).toMatchObject([{ found: true }])
    expect(await resolveRefs(w.deps, 'zed', 'acme', targets)).toMatchObject([{ found: false }])
    await expect(resolveRefs(w.deps, 'eve', 'acme', targets)).rejects.toMatchObject({ _tag: 'NotFound' })
    expect((await searchRefTargets(w.deps, 'mia', 'acme', 'login')).map(hit => hit.id)).toEqual([REF.issue, REF.doc, REF.idea])
    await expect(searchRefTargets(w.deps, 'eve', 'acme', 'login')).rejects.toMatchObject({ _tag: 'NotFound' })
  })
})
