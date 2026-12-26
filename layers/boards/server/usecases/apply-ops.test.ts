import { beforeEach, describe, expect, it } from 'vitest'
import { Schema } from 'effect'
import { Card as CardSchema, CARD_TYPES } from '../../shared/card'
import type { CardOf } from '../../shared/card'
import { newCard, newLine } from '../../shared/defaults'
import type { CardId } from '../../shared/ids'
import { byOrder, keyBetween } from '../../shared/order'
import { getBoard } from './testing'
import { boardsWorld } from './fixture'
import { REF, seedRefTargets } from './ref-fixture'
import type { BoardsWorld } from './fixture'
import { eq } from 'drizzle-orm'
import { boardCards } from '../db/schema'

let w: BoardsWorld
let home: CardId

beforeEach(async () => {
  w = await boardsWorld()
  home = await w.board()
})

const rev = async (id: string) => (await w.get(id)).rev
const live = async (id: string) => (await w.get(id)).deletedAt === null

describe('applyOps: revisions and rollback (S4)', () => {
  it('returns the new rev of every created or touched card', async () => {
    const a = newCard('note', { boardId: home })
    const b = newCard('note', { boardId: home })

    const result = await w.ops('mia', 'acme', [
      { _tag: 'create', card: a },
      { _tag: 'create', card: b },
      { _tag: 'update', id: a.id, rev: 0, set: { x: 5 } }
    ])

    expect(result.results).toEqual([{ id: a.id, rev: 1 }, { id: b.id, rev: 1 }])
    expect((await w.get(a.id)).x).toBe(5)
  })

  it('bumps a rev once per batch even when a card is touched twice', async () => {
    const note = await w.make(home, 'note')

    const result = await w.ops('mia', 'acme', [
      { _tag: 'update', id: note.id, rev: 1, set: { x: 1 } },
      { _tag: 'update', id: note.id, rev: 1, set: { y: 2 } }
    ])

    expect(result.results).toEqual([{ id: note.id, rev: 2 }])
    expect(await w.get(note.id)).toMatchObject({ x: 1, y: 2, rev: 2 })
  })

  it('two consecutive batches succeed when the second carries the rev from the first', async () => {
    const note = await w.make(home, 'note')
    const first = await w.ops('mia', 'acme', [{ _tag: 'update', id: note.id, rev: note.rev, set: { x: 10 } }])
    const next = first.results[0]!.rev

    const second = await w.ops('mia', 'acme', [{ _tag: 'update', id: note.id, rev: next, set: { x: 20 } }])

    expect(second.results[0]!.rev).toBe(next + 1)
  })

  it('rejects the whole batch on a stale rev, listing every conflict, and writes nothing', async () => {
    const a = await w.make(home, 'note')
    const b = await w.make(home, 'note')
    const before = await w.snapshot()

    const failure = await w.ops('mia', 'acme', [
      { _tag: 'update', id: a.id, rev: 1, set: { x: 99 } },
      { _tag: 'update', id: b.id, rev: 7, set: { x: 99 } },
      { _tag: 'create', card: newCard('note', { boardId: home }) }
    ]).catch((error: unknown) => error)

    expect(failure).toMatchObject({ _tag: 'RevisionConflict', conflicts: [{ id: b.id, expectedRev: 7, actualRev: 1 }] })
    expect(await w.snapshot()).toEqual(before)
  })

  it('rejects a stale rev on a later op for the same card', async () => {
    const note = await w.make(home, 'note')

    await expect(w.ops('mia', 'acme', [
      { _tag: 'update', id: note.id, rev: 1, set: { x: 1 } },
      { _tag: 'update', id: note.id, rev: 0, set: { y: 2 } }
    ])).rejects.toMatchObject({ _tag: 'RevisionConflict' })
  })

  it('rolls back earlier ops when a later op fails', async () => {
    const note = await w.make(home, 'note')
    const inner = await w.make(home, 'board')
    const before = await w.snapshot()

    await expect(w.ops('mia', 'acme', [
      { _tag: 'update', id: note.id, rev: 1, set: { x: 99 } },
      { _tag: 'create', card: newCard('note', { boardId: home }) },
      { _tag: 'move', id: inner.id, rev: 1, to: { boardId: inner.id, columnId: null } }
    ])).rejects.toMatchObject({ _tag: 'CyclicMove' })

    expect(await w.snapshot()).toEqual(before)
  })

  it('rejects a duplicate id with IdConflict', async () => {
    const note = await w.make(home, 'note')

    await expect(w.ops('mia', 'acme', [{ _tag: 'create', card: newCard('note', { boardId: home, id: note.id }) }]))
      .rejects.toMatchObject({ _tag: 'IdConflict' })
  })

  it('fails with CardNotFound for an unknown or trashed card', async () => {
    const note = await w.make(home, 'note')
    await w.ops('mia', 'acme', [{ _tag: 'delete', id: note.id, rev: 1 }])

    await expect(w.ops('mia', 'acme', [{ _tag: 'update', id: note.id, rev: 2, set: { x: 1 } }])).rejects.toMatchObject({ _tag: 'CardNotFound' })
    await expect(w.ops('mia', 'acme', [{ _tag: 'delete', id: newCard('note', { boardId: home }).id, rev: 1 }])).rejects.toMatchObject({ _tag: 'CardNotFound' })
  })

  it('rejects creating a card on a missing or trashed board', async () => {
    const board = await w.make(home, 'board')
    await w.ops('mia', 'acme', [{ _tag: 'delete', id: board.id, rev: 1 }])

    await expect(w.ops('mia', 'acme', [{ _tag: 'create', card: newCard('note', { boardId: board.id }) }])).rejects.toMatchObject({ _tag: 'BoardNotFound' })
    await expect(w.ops('mia', 'acme', [{ _tag: 'create', card: newCard('note', { boardId: newCard('note', { boardId: home }).id }) }])).rejects.toMatchObject({ _tag: 'BoardNotFound' })
  })

  it('a create op without a board is refused (top-level boards come from the create-board endpoint)', async () => {
    const before = await w.snapshot()
    const card = { ...newCard('board', { boardId: home }), boardId: null } as never

    await expect(w.ops('mia', 'acme', [{ _tag: 'create', card }])).rejects.toMatchObject({ _tag: 'InvalidOp' })
    expect(await w.snapshot()).toEqual(before)
  })

  it('a move can neither target nor produce a null board', async () => {
    const note = await w.make(home, 'note')
    const top = await w.board()

    await expect(w.ops('mia', 'acme', [{ _tag: 'move', id: note.id, rev: 1, to: { boardId: null, columnId: null } as never }])).rejects.toMatchObject({ _tag: 'InvalidOp' })
    await expect(w.ops('mia', 'acme', [{ _tag: 'move', id: note.id, rev: 1, to: { columnId: null } as never }])).rejects.toBeDefined()
    expect((await w.get(top)).boardId).toBeNull()
  })

  it('stored cards decode with the Card schema', async () => {
    await seedRefTargets(w.db, w.acme.id, w.evil.id)
    for (const type of CARD_TYPES) {
      // A ref needs a target the actor may see (phase 2 D2).
      await (type === 'ref' ? w.make(home, 'ref', { content: { kind: 'issue', targetId: REF.issue } }) : w.make(home, type))
    }

    for (const row of await w.snapshot()) {
      expect(Schema.is(CardSchema)((await w.get(row.id)))).toBe(true)
    }
  })
})

describe('columns (S3)', () => {
  const columnOrder = async (columnId: CardId) =>
    (await getBoard(w.deps, 'mia', 'acme', home)).cards.filter(c => c.columnId === columnId).sort(byOrder).map(c => c.id)

  it('appends to the end, inserts at a key, reorders and removes', async () => {
    const col = await w.make(home, 'column')
    const a = await w.make(home, 'note', { columnId: col.id })
    const b = await w.make(home, 'note', { columnId: col.id })
    const c = await w.make(home, 'note', { columnId: col.id })
    expect(await columnOrder(col.id)).toEqual([a.id, b.id, c.id])

    // insert d between a and b
    const d = await w.make(home, 'note', { columnId: col.id, order: keyBetween(a.order, b.order) })
    expect(await columnOrder(col.id)).toEqual([a.id, d.id, b.id, c.id])

    // move c to the top
    await w.ops('mia', 'acme', [{ _tag: 'move', id: c.id, rev: c.rev, to: { boardId: home, columnId: col.id, order: keyBetween(null, a.order) } }])
    expect(await columnOrder(col.id)).toEqual([c.id, a.id, d.id, b.id])

    // remove d (trash) keeps the others in order
    await w.ops('mia', 'acme', [{ _tag: 'delete', id: d.id, rev: d.rev }])
    expect(await columnOrder(col.id)).toEqual([c.id, a.id, b.id])
  })

  it('moves a card out of a column onto the canvas and back, siblings keep their order', async () => {
    const col = await w.make(home, 'column')
    const a = await w.make(home, 'note', { columnId: col.id })
    const b = await w.make(home, 'note', { columnId: col.id })
    const c = await w.make(home, 'note', { columnId: col.id })

    await w.ops('mia', 'acme', [{ _tag: 'move', id: b.id, rev: b.rev, to: { boardId: home, columnId: null, x: 900, y: 50 } }])
    expect(await columnOrder(col.id)).toEqual([a.id, c.id])
    expect(await w.get(b.id)).toMatchObject({ columnId: null, order: '', x: 900, y: 50 })

    await w.ops('mia', 'acme', [{ _tag: 'move', id: b.id, rev: 2, to: { boardId: home, columnId: col.id } }])
    expect(await columnOrder(col.id)).toEqual([a.id, c.id, b.id])
  })

  it('rejects a column inside a column and a column of another board', async () => {
    const col = await w.make(home, 'column')
    const other = await w.make(home, 'board')

    await expect(w.ops('mia', 'acme', [{ _tag: 'create', card: newCard('column', { boardId: home, columnId: col.id }) }])).rejects.toMatchObject({ _tag: 'InvalidOp' })
    await expect(w.ops('mia', 'acme', [{ _tag: 'create', card: newCard('note', { boardId: other.id, columnId: col.id }) }])).rejects.toMatchObject({ _tag: 'InvalidOp' })
  })

  it('validates content against the card type and recomputes note projections', async () => {
    const note = await w.make(home, 'note')
    const doc = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'hello' }, { type: 'text', text: ' world', marks: [{ type: 'bold' }] }] }] }

    await w.ops('mia', 'acme', [{ _tag: 'update', id: note.id, rev: note.rev, set: { content: { doc } } }])

    expect((await w.get(note.id)).content).toEqual({ doc, markdown: 'hello **world**', text: 'hello world' })
    const todo = await w.make(home, 'todo')
    await expect(w.ops('mia', 'acme', [{ _tag: 'update', id: todo.id, rev: todo.rev, set: { content: { items: 'nope' } } }])).rejects.toMatchObject({ _tag: 'InvalidOp' })
  })

  it('refuses a note document the codec cannot read', async () => {
    const note = await w.make(home, 'note')
    const before = await w.snapshot()

    await expect(w.ops('mia', 'acme', [{ _tag: 'update', id: note.id, rev: note.rev, set: { content: { doc: { type: 'doc', content: [{ type: 'bogusNode' }] } } } }]))
      .rejects.toMatchObject({ _tag: 'InvalidOp' })
    expect(await w.snapshot()).toEqual(before)
  })
})

describe('boards and moves (S1)', () => {
  it('nests boards and builds the breadcrumb path', async () => {
    let parent = home
    const ids: string[] = []
    for (let i = 0; i < 5; i++) {
      const b = await w.make(parent, 'board')
      ids.push(b.id)
      parent = b.id
    }

    const { path } = await getBoard(w.deps, 'mia', 'acme', parent)

    expect(path.map(b => b.id)).toEqual([home, ...ids])
  })

  it('rejects moving a board into itself or a descendant', async () => {
    const a = await w.make(home, 'board')
    const b = await w.make(a.id, 'board')
    const c = await w.make(b.id, 'board')

    await expect(w.ops('mia', 'acme', [{ _tag: 'move', id: a.id, rev: a.rev, to: { boardId: a.id, columnId: null } }])).rejects.toMatchObject({ _tag: 'CyclicMove' })
    await expect(w.ops('mia', 'acme', [{ _tag: 'move', id: a.id, rev: a.rev, to: { boardId: c.id, columnId: null } }])).rejects.toMatchObject({ _tag: 'CyclicMove' })
  })

  it('rejects a column move that would carry a board into its own descendant', async () => {
    const col = await w.make(home, 'column')
    const inner = await w.make(home, 'board', { columnId: col.id })

    await expect(w.ops('mia', 'acme', [{ _tag: 'move', id: col.id, rev: col.rev, to: { boardId: inner.id, columnId: null } }])).rejects.toMatchObject({ _tag: 'CyclicMove' })
  })

  it('moves a card into a board (gone from the source, present in the target)', async () => {
    const target = await w.make(home, 'board')
    const note = await w.make(home, 'note')

    await w.ops('mia', 'acme', [{ _tag: 'move', id: note.id, rev: note.rev, to: { boardId: target.id, columnId: null, x: 10, y: 20 } }])

    expect((await getBoard(w.deps, 'mia', 'acme', home)).cards.map(c => c.id)).not.toContain(note.id)
    expect((await getBoard(w.deps, 'mia', 'acme', target.id)).cards.map(c => c.id)).toContain(note.id)
    expect(await w.get(note.id)).toMatchObject({ x: 10, y: 20, rev: 2 })
  })

  it('moving a column to another board carries its children', async () => {
    const target = await w.make(home, 'board')
    const col = await w.make(home, 'column')
    const child = await w.make(home, 'note', { columnId: col.id })

    const result = await w.ops('mia', 'acme', [{ _tag: 'move', id: col.id, rev: col.rev, to: { boardId: target.id, columnId: null } }])

    expect((await w.get(child.id)).boardId).toBe(target.id)
    expect(result.results).toContainEqual({ id: child.id, rev: 2 })
  })

  it('getBoard fails for a missing, trashed or non-board card', async () => {
    const b = await w.make(home, 'board')
    await w.ops('mia', 'acme', [{ _tag: 'delete', id: b.id, rev: b.rev }])
    const note = await w.make(home, 'note')

    await expect(getBoard(w.deps, 'mia', 'acme', b.id)).rejects.toMatchObject({ _tag: 'BoardNotFound' })
    await expect(getBoard(w.deps, 'mia', 'acme', note.id)).rejects.toMatchObject({ _tag: 'BoardNotFound' })
  })
})

describe('lines (cards of type "line")', () => {
  it('connect two cards: a line card with both ends attached', async () => {
    const a = await w.make(home, 'note', { x: 0, y: 0 })
    const b = await w.make(home, 'note', { x: 600, y: 0 })
    const line = newLine(home, { _tag: 'card', id: a.id }, { _tag: 'card', id: b.id }, { content: { label: 'leads to' } })

    await w.ops('mia', 'acme', [{ _tag: 'create', card: line }])

    expect((await w.get(line.id) as CardOf<'line'>).content).toEqual({
      from: { _tag: 'card', id: a.id },
      to: { _tag: 'card', id: b.id },
      bend: 0,
      arrowStart: false,
      arrowEnd: true,
      dashed: false,
      label: 'leads to'
    })
  })

  it('rejects bad content and columns', async () => {
    const column = await w.make(home, 'column')
    const bad = { ...newLine(home, { _tag: 'point', x: 0, y: 0 }, { _tag: 'point', x: 1, y: 1 }), content: { from: { _tag: 'card', id: 'nope' } } }
    const inColumn = { ...newLine(home, { _tag: 'point', x: 0, y: 0 }, { _tag: 'point', x: 1, y: 1 }), columnId: column.id }
    const free = newLine(home, { _tag: 'point', x: 0, y: 0 }, { _tag: 'point', x: 1, y: 1 })

    await expect(w.ops('mia', 'acme', [{ _tag: 'create', card: bad as never }])).rejects.toMatchObject({ _tag: 'InvalidOp' })
    await expect(w.ops('mia', 'acme', [{ _tag: 'create', card: inColumn }])).rejects.toMatchObject({ _tag: 'InvalidOp' })
    await w.ops('mia', 'acme', [{ _tag: 'create', card: free }])
    await expect(w.ops('mia', 'acme', [{ _tag: 'move', id: free.id, rev: 1, to: { boardId: home, columnId: column.id } }])).rejects.toMatchObject({ _tag: 'InvalidOp' })
  })

  it('refuses a line end on another workspace\'s card, a missing card or a line (phase 1 follow-up)', async () => {
    const a = await w.make(home, 'note')
    const theirBoard = await w.board('eve', {}, 'evil')
    const theirs = await w.make(theirBoard, 'note', {}, 'eve', 'evil')
    const free = newLine(home, { _tag: 'point', x: 0, y: 0 }, { _tag: 'point', x: 1, y: 1 })
    await w.ops('mia', 'acme', [{ _tag: 'create', card: free }])
    const before = await w.snapshot()

    for (const end of [theirs.id, newCard('note', { boardId: home }).id, free.id]) {
      const line = newLine(home, { _tag: 'card', id: a.id }, { _tag: 'card', id: end })
      await expect(w.ops('mia', 'acme', [{ _tag: 'create', card: line }])).rejects.toMatchObject({ _tag: 'InvalidOp' })
      await expect(w.ops('mia', 'acme', [{ _tag: 'update', id: free.id, rev: 1, set: { content: { ...free.content, to: { _tag: 'card', id: end } } } }]))
        .rejects.toMatchObject({ _tag: 'InvalidOp' })
    }
    expect(await w.snapshot()).toEqual(before)
  })

  it('judges a line by its ends when the batch is done, not by an end a later op replaced (verify advisory)', async () => {
    const a = await w.make(home, 'note')
    const line = newLine(home, { _tag: 'card', id: a.id }, { _tag: 'card', id: newCard('note', { boardId: home }).id })
    await w.ops('mia', 'acme', [
      { _tag: 'create', card: line },
      { _tag: 'update', id: line.id, rev: 0, set: { content: { ...line.content, to: { _tag: 'point', x: 5, y: 5 } } } }
    ])
    expect((await w.get(line.id) as CardOf<'line'>).content.to).toEqual({ _tag: 'point', x: 5, y: 5 })
  })

  it('takes a line to a card made later in the same batch, and keeps an end it already had', async () => {
    const b = newCard('note', { boardId: home })
    const line = newLine(home, { _tag: 'point', x: 0, y: 0 }, { _tag: 'card', id: b.id })
    await w.ops('mia', 'acme', [{ _tag: 'create', card: line }, { _tag: 'create', card: b }])

    // the end's card is purged later: the line's other edits still go through
    await w.db.delete(boardCards).where(eq(boardCards.id, b.id))
    await w.ops('mia', 'acme', [{ _tag: 'update', id: line.id, rev: 1, set: { content: { ...line.content, label: 'still here' } } }])
    expect((await w.get(line.id) as CardOf<'line'>).content.label).toBe('still here')
  })

  describe('lines follow their cards when a batch moves or trashes them', () => {
    const setup = async () => {
      const other = await w.make(home, 'board')
      const a = await w.make(home, 'note', { x: 0, y: 0 })
      const b = await w.make(home, 'note', { x: 600, y: 0 })
      const ab = newLine(home, { _tag: 'card', id: a.id }, { _tag: 'card', id: b.id })
      await w.ops('mia', 'acme', [{ _tag: 'create', card: ab }])
      return { other, a, b, ab }
    }
    const restoreOp = async (id: CardId) => ({ _tag: 'restore' as const, id, rev: await rev(id) })

    it('a card moved away alone leaves a free end where it was', async () => {
      const { other, a, b, ab } = await setup()

      await w.ops('mia', 'acme', [{ _tag: 'move', id: a.id, rev: 1, to: { boardId: other.id, columnId: null, x: 10, y: 10 } }])

      const line = await w.get(ab.id) as CardOf<'line'>
      const center = { x: a.x + a.w / 2, y: a.y + a.h / 2 }
      expect(line.boardId).toBe(home)
      expect(line.content.from).toEqual({ _tag: 'point', ...center })
      expect(line.content.to).toEqual({ _tag: 'card', id: b.id })
      expect(line).toMatchObject({ x: center.x, y: b.y, w: b.x + b.w - center.x, h: b.h })
    })

    it('a line goes along when all its cards move to the same board', async () => {
      const { other, a, b, ab } = await setup()

      await w.ops('mia', 'acme', [
        { _tag: 'move', id: a.id, rev: 1, to: { boardId: other.id, columnId: null, x: 0, y: 500 } },
        { _tag: 'move', id: b.id, rev: 1, to: { boardId: other.id, columnId: null, x: 400, y: 500 } }
      ])

      const line = await w.get(ab.id) as CardOf<'line'>
      const [na, nb] = [await w.get(a.id), await w.get(b.id)]
      expect(line.boardId).toBe(other.id)
      expect(line.content.from).toEqual({ _tag: 'card', id: a.id })
      expect(line).toMatchObject({ x: na.x, y: na.y, w: nb.x + nb.w - na.x, h: Math.max(na.h, nb.h) })
    })

    it('a column moved away detaches the lines of the cards in it, at the column', async () => {
      const other = await w.make(home, 'board')
      const col = await w.make(home, 'column', { x: 0, y: 0 })
      const child = await w.make(home, 'note', { columnId: col.id })
      const b = await w.make(home, 'note', { x: 900, y: 0 })
      const line = newLine(home, { _tag: 'card', id: child.id }, { _tag: 'card', id: b.id })
      await w.ops('mia', 'acme', [{ _tag: 'create', card: line }])

      await w.ops('mia', 'acme', [{ _tag: 'move', id: col.id, rev: 1, to: { boardId: other.id, columnId: null } }])

      expect((await w.get(line.id) as CardOf<'line'>).content.from).toEqual({ _tag: 'point', x: col.x + col.w / 2, y: col.y + col.h / 2 })
    })

    it('trashing a card trashes its lines with it, and restoring brings them back', async () => {
      const { a, ab } = await setup()

      await w.ops('mia', 'acme', [{ _tag: 'delete', id: a.id, rev: 1 }])
      expect((await w.get(ab.id)).deletedAt).toBe((await w.get(a.id)).deletedAt)
      await w.ops('mia', 'acme', [await restoreOp(a.id)])

      expect(await live(ab.id)).toBe(true)
    })

    it('a line whose other end is still in the trash stays there', async () => {
      const { a, b, ab } = await setup()
      await w.ops('mia', 'acme', [{ _tag: 'delete', id: a.id, rev: 1 }, { _tag: 'delete', id: b.id, rev: 1 }])

      await w.ops('mia', 'acme', [await restoreOp(a.id)])
      expect(await live(ab.id)).toBe(false)
      await w.ops('mia', 'acme', [await restoreOp(b.id)])
      expect(await live(ab.id)).toBe(true)
    })

    it('a line trashed on its own, later, stays in the trash when its card comes back', async () => {
      const { a, b, ab } = await setup()
      const loose = newLine(home, { _tag: 'point', x: 0, y: 0 }, { _tag: 'point', x: 9, y: 9 })
      await w.ops('mia', 'acme', [{ _tag: 'create', card: loose }])
      await w.ops('mia', 'acme', [{ _tag: 'delete', id: b.id, rev: 1 }])
      await w.ops('mia', 'acme', [{ _tag: 'delete', id: loose.id, rev: 1 }])

      await w.ops('mia', 'acme', [await restoreOp(b.id)])

      expect(await live(b.id)).toBe(true)
      expect(await live(ab.id)).toBe(true)
      expect(await live(loose.id)).toBe(false)
      expect(await live(a.id)).toBe(true)
    })

    it('restoring a column brings back the lines of the cards in it', async () => {
      const col = await w.make(home, 'column')
      const child = await w.make(home, 'note', { columnId: col.id })
      const b = await w.make(home, 'note', { x: 900 })
      const line = newLine(home, { _tag: 'card', id: child.id }, { _tag: 'card', id: b.id })
      await w.ops('mia', 'acme', [{ _tag: 'create', card: line }])
      await w.ops('mia', 'acme', [{ _tag: 'delete', id: col.id, rev: 1 }])
      expect(await live(line.id)).toBe(false)

      await w.ops('mia', 'acme', [await restoreOp(col.id)])

      expect(await live(line.id)).toBe(true)
    })

    it('a card moved away and back in one batch keeps its line attached', async () => {
      const { other, a, b, ab } = await setup()

      await w.ops('mia', 'acme', [
        { _tag: 'move', id: a.id, rev: 1, to: { boardId: other.id, columnId: null } },
        { _tag: 'move', id: a.id, rev: 1, to: { boardId: home, columnId: null } }
      ])

      const line = await w.get(ab.id) as CardOf<'line'>
      expect(line.content.from).toEqual({ _tag: 'card', id: a.id })
      expect(line.content.to).toEqual({ _tag: 'card', id: b.id })
      expect(line.rev).toBe(1)
    })

    it('a column child trashed on its own before its column keeps its line in the trash', async () => {
      const col = await w.make(home, 'column')
      const x = await w.make(home, 'note', { columnId: col.id })
      const b = await w.make(home, 'note', { x: 900 })
      const line = newLine(home, { _tag: 'card', id: x.id }, { _tag: 'card', id: b.id })
      await w.ops('mia', 'acme', [{ _tag: 'create', card: line }])

      await w.ops('mia', 'acme', [{ _tag: 'delete', id: x.id, rev: 1 }, { _tag: 'delete', id: col.id, rev: 1 }, { _tag: 'restore', id: col.id, rev: 1 }])

      expect(await live(x.id)).toBe(false)
      expect(await live(line.id)).toBe(false)
    })

    it('a card restored and moved away in one batch does not bring back a line on the old board', async () => {
      const { other, a, ab } = await setup()
      await w.ops('mia', 'acme', [{ _tag: 'delete', id: a.id, rev: 1 }])

      await w.ops('mia', 'acme', [{ _tag: 'restore', id: a.id, rev: 2 }, { _tag: 'move', id: a.id, rev: 2, to: { boardId: other.id, columnId: null } }])

      expect((await w.get(a.id)).boardId).toBe(other.id)
      expect(await live(ab.id)).toBe(false)
    })

    it('a batch that already updates the lines applies as sent', async () => {
      const { other, a, b, ab } = await setup()
      const content = { ...ab.content, from: { _tag: 'point' as const, x: 7, y: 7 } }

      const result = await w.ops('mia', 'acme', [
        { _tag: 'move', id: a.id, rev: 1, to: { boardId: other.id, columnId: null } },
        { _tag: 'update', id: ab.id, rev: 1, set: { content } }
      ])

      const line = await w.get(ab.id) as CardOf<'line'>
      expect(line.content.from).toEqual({ _tag: 'point', x: 7, y: 7 })
      expect(line.content.to).toEqual({ _tag: 'card', id: b.id })
      expect(result.results.find(r => r.id === ab.id)?.rev).toBe(2)
    })
  })
})
