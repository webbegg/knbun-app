import { beforeEach, describe, expect, it } from 'vitest'
import { eq, sql } from 'drizzle-orm'
import { boardCards } from '../db/schema'
import { createBoardRepository, deadCardIds } from './board-repository'
import { boardsWorld } from '../usecases/fixture'
import { REF, seedRefTargets } from '../usecases/ref-fixture'
import type { BoardsWorld } from '../usecases/fixture'
import type { CardId } from '../../shared/ids'
import { keyBetween } from '../../shared/order'

// Phase 2 S3, D5, D14: card search over `search_text`, and ref backlinks, live cards only.

let w: BoardsWorld
let top: CardId

const note = (text: string) => ({ doc: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] }, markdown: text, text })
const found = async (query: string, workspaceId = w.acme.id) =>
  (await createBoardRepository(w.db).searchCards(workspaceId, query, 20)).map(hit => hit.id)

beforeEach(async () => {
  w = await boardsWorld()
  await seedRefTargets(w.db, w.acme.id, w.evil.id)
  top = await w.board('mia', { title: 'Top' })
})

describe('searchCards (S3)', () => {
  it('finds each card type by a word in its text', async () => {
    const n = await w.make(top, 'note', { content: note('the quick zebra') })
    const t = await w.make(top, 'todo', { content: { title: 'Chores', items: [{ id: 'a', text: 'feed the yak', done: false }] } })
    const c = await w.make(top, 'column', { content: { title: 'Ocelot ideas', collapsed: false } })
    const b = await w.make(top, 'board', { content: { title: 'Lemur plans', icon: null } })
    const l = await w.make(top, 'line', { content: { label: 'depends on gnu' } })

    expect(await found('zebra')).toEqual([n.id])
    expect(await found('YAK')).toEqual([t.id])
    expect(await found('chores')).toEqual([t.id])
    expect(await found('ocelot')).toEqual([c.id])
    expect(await found('lemur')).toEqual([b.id])
    expect(await found('gnu')).toEqual([l.id])
  })

  it('finds top-level boards by title too, with no board above them (review R3-001)', async () => {
    const hits = await createBoardRepository(w.db).searchCards(w.acme.id, 'top', 20)
    expect(hits).toMatchObject([{ id: top, type: 'board', boardId: null, text: 'Top' }])
  })

  it('walks the trash through the workspace indexes, never a full scan (review R4-001)', async () => {
    const plan = await w.db.all<{ detail: string }>(sql`EXPLAIN QUERY PLAN SELECT id FROM board_cards WHERE id NOT IN (${deadCardIds(w.acme.id)})`)
    const details = plan.map(row => row.detail)
    expect(details.some(d => d.includes('board_cards_workspace_board_idx'))).toBe(true)
    expect(details.some(d => d.includes('board_cards_workspace_column_idx'))).toBe(true)
    expect(details.filter(d => /^SCAN c\b/.test(d))).toEqual([])
    // each step looks up the children of one dead card, not the whole workspace (verify B1, round 2)
    expect(details.filter(d => d.includes('board_cards_workspace_board_idx (workspace_id=? AND board_id=?)'))).toHaveLength(1)
    expect(details.filter(d => d.includes('board_cards_workspace_column_idx (workspace_id=? AND column_id=?)'))).toHaveLength(1)
  })

  it('answers each hit with its board and its text', async () => {
    const n = await w.make(top, 'note', { content: note('the quick zebra') })
    const [hit] = await createBoardRepository(w.db).searchCards(w.acme.id, 'zebra', 20)
    expect(hit).toMatchObject({ id: n.id, type: 'note', boardId: top, text: 'the quick zebra' })
  })

  it('ignores trashed cards and cards under a trashed board or column', async () => {
    const trashed = await w.make(top, 'note', { content: note('zebra one') })
    const inner = await w.make(top, 'board', { content: { title: 'Inner', icon: null } })
    await w.make(inner.id, 'note', { content: note('zebra two') })
    const col = await w.make(top, 'column')
    await w.make(top, 'note', { columnId: col.id, order: keyBetween(null, null), content: note('zebra three') })
    const kept = await w.make(top, 'note', { content: note('zebra kept') })

    await w.ops('mia', 'acme', [
      { _tag: 'delete', id: trashed.id, rev: trashed.rev },
      { _tag: 'delete', id: inner.id, rev: inner.rev },
      { _tag: 'delete', id: col.id, rev: col.rev }
    ])

    expect(await found('zebra')).toEqual([kept.id])
  })

  it('ignores a trashed top-level board\'s cards', async () => {
    await w.make(top, 'note', { content: note('zebra') })
    await w.db.update(boardCards).set({ deletedAt: 1 }).where(eq(boardCards.id, top))
    expect(await found('zebra')).toEqual([])
  })

  it('never answers another workspace\'s cards', async () => {
    const theirs = await w.board('eve', {}, 'evil')
    await w.make(theirs, 'note', { content: note('zebra') }, 'eve', 'evil')
    expect(await found('zebra')).toEqual([])
    expect(await found('zebra', w.evil.id)).toHaveLength(1)
  })

  it('treats % and _ in the query as plain characters', async () => {
    await w.make(top, 'note', { content: note('nothing here') })
    const pct = await w.make(top, 'note', { content: note('100% done') })
    expect(await found('%')).toEqual([pct.id])
    expect(await found('_')).toEqual([])
  })
})

describe('backlinks (S7, D14)', () => {
  const ref = (targetId: string) => ({ kind: 'issue' as const, targetId })

  it('lists the boards holding a live ref to the item, once each', async () => {
    const other = await w.board('mia', { title: 'Other' })
    await w.make(top, 'ref', { content: ref(REF.issue) })
    await w.make(top, 'ref', { content: ref(REF.issue) })
    await w.make(other, 'ref', { content: ref(REF.issue) })
    await w.make(other, 'ref', { content: ref(REF.trashedIssue) })

    const boards = await createBoardRepository(w.db).backlinks(w.acme.id, 'issue', REF.issue)
    expect(boards.map(b => b.id).sort()).toEqual([top, other].sort())
    expect(boards.find(b => b.id === top)?.title).toBe('Top')
  })

  it('leaves out refs that are trashed or under a trashed board, and other kinds', async () => {
    const inner = await w.make(top, 'board', { content: { title: 'Inner', icon: null } })
    await w.make(inner.id, 'ref', { content: ref(REF.issue) })
    const trashed = await w.make(top, 'ref', { content: ref(REF.issue) })
    await w.make(top, 'ref', { content: { kind: 'doc', targetId: REF.doc } })
    await w.ops('mia', 'acme', [{ _tag: 'delete', id: inner.id, rev: inner.rev }, { _tag: 'delete', id: trashed.id, rev: trashed.rev }])

    expect(await createBoardRepository(w.db).backlinks(w.acme.id, 'issue', REF.issue)).toEqual([])
  })

  it('writes ref_kind and ref_id, and an empty search_text, for a ref', async () => {
    const card = await w.make(top, 'ref', { content: ref(REF.issue) })
    const [row] = await w.db.select({ refKind: boardCards.refKind, refId: boardCards.refId, searchText: boardCards.searchText }).from(boardCards).where(eq(boardCards.id, card.id))
    expect(row).toEqual({ refKind: 'issue', refId: REF.issue, searchText: '' })
  })
})
