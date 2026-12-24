import { describe, expect, it } from 'vitest'
import { Schema } from 'effect'
import { CARD_TYPES, NewCard, plainTextOf } from './card'
import type { CardOf, Card } from './card'
import { DEFAULT_CONTENT, DEFAULT_SIZE, newCard, newLine } from './defaults'
import { CardId, makeCardId } from './ids'
import { applyOpsLocal } from './local'
import { keyAt, keyBetween } from './order'
import { Op, OpsRequest } from './ops'

const board = makeCardId()

describe('card defaults', () => {
  it('has the five phase-1 types and phase 2\'s ref', () => {
    expect([...CARD_TYPES].sort()).toEqual(['board', 'column', 'line', 'note', 'ref', 'todo'])
  })

  it('a ref points at an issue, a document or an idea by id, and has no text of its own', () => {
    const card = newCard('ref', { boardId: board, content: { kind: 'doc', targetId: 'd1' } })
    expect(Schema.is(NewCard)(card)).toBe(true)
    expect(Schema.is(NewCard)({ ...card, content: { kind: 'url', targetId: 'd1' } })).toBe(false)
    expect(Schema.is(NewCard)({ ...card, content: { kind: 'doc', targetId: 'x'.repeat(65) } })).toBe(false)
    expect(plainTextOf({ ...card, rev: 1, createdAt: 1, updatedAt: 1, deletedAt: null } as Card)).toBe('')
    expect(DEFAULT_SIZE.ref).toEqual({ w: 240, h: 72 })
    expect(DEFAULT_CONTENT.ref).toEqual({ kind: 'issue', targetId: '' })
  })

  it.each(CARD_TYPES)('%s gets its default size and content, centered on the point', (type) => {
    const card = newCard(type, { boardId: board, x: 500, y: 400 })

    expect(card.w).toBe(DEFAULT_SIZE[type].w)
    expect(card.content).toEqual(DEFAULT_CONTENT[type])
    expect(card.x + card.w / 2).toBeCloseTo(500, 0)
    expect(Schema.is(CardId)(card.id)).toBe(true)
    expect(Schema.is(NewCard)(card)).toBe(true)
  })

  it('generates sortable UUIDv7 ids', () => {
    const a = makeCardId(1000)
    const b = makeCardId(2000)

    expect(a < b).toBe(true)
    expect(Schema.is(CardId)(a)).toBe(true)
  })

  it('a free line\'s placement is the box around its ends', () => {
    const line = newLine(board, { _tag: 'point', x: 100, y: 300 }, { _tag: 'point', x: 400, y: 200 })

    expect(line).toMatchObject({ x: 100, y: 200, w: 300, h: 100, columnId: null })
  })

  it('plain text of a card by type', () => {
    const line = { ...newLine(board, { _tag: 'point', x: 0, y: 0 }, { _tag: 'point', x: 1, y: 1 }, { content: { label: 'leads to' } }), rev: 0, createdAt: 0, updatedAt: 0, deletedAt: null } as Card
    const todo = { ...newCard('todo', { boardId: board, content: { title: 'Pack', items: [{ id: 'a', text: 'tent', done: false }] } }), rev: 0, createdAt: 0, updatedAt: 0, deletedAt: null } as Card

    expect(plainTextOf(line)).toBe('leads to')
    expect(plainTextOf(todo)).toBe('Pack\ntent')
  })
})

describe('the wire schemas', () => {
  it('refuse the media types left for phase 3', () => {
    const link = { ...newCard('note', { boardId: board }), type: 'link' }

    expect(Schema.is(NewCard)(link)).toBe(false)
  })

  it('a new card must name a board', () => {
    expect(Schema.is(NewCard)({ ...newCard('note', { boardId: board }), boardId: null })).toBe(false)
    const { boardId: _, ...withoutBoard } = newCard('note', { boardId: board })
    expect(Schema.is(NewCard)(withoutBoard)).toBe(false)
  })

  it('a move can neither target nor produce a null board', () => {
    const note = newCard('note', { boardId: board })

    expect(Schema.is(Op)({ _tag: 'move', id: note.id, rev: 1, to: { boardId: null, columnId: null } })).toBe(false)
    expect(Schema.is(Op)({ _tag: 'move', id: note.id, rev: 1, to: { columnId: null } })).toBe(false)
    expect(Schema.is(Op)({ _tag: 'move', id: note.id, rev: 1, to: { boardId: board, columnId: null } })).toBe(true)
  })

  it('a batch id is 8 to 64 characters', () => {
    expect(Schema.is(OpsRequest)({ ops: [], batchId: 'short' })).toBe(false)
    expect(Schema.is(OpsRequest)({ ops: [], batchId: 'long-enough-id' })).toBe(true)
    expect(Schema.is(OpsRequest)({ ops: [] })).toBe(true)
  })
})

describe('fractional order keys', () => {
  it('always finds a key between two keys', () => {
    let lo: string | null = null
    let hi: string | null = null
    const keys: string[] = []
    for (let i = 0; i < 200; i++) {
      const k = keyBetween(lo, hi)
      if (lo !== null) {
        expect(k > lo).toBe(true)
      }
      if (hi !== null) {
        expect(k < hi).toBe(true)
      }
      keys.push(k)
      if (i % 2) {
        hi = k
      } else {
        lo = k
      }
    }
    expect(new Set(keys).size).toBe(200)
  })

  it('keyAt places an item at an index', () => {
    const items = [{ order: 'a' }, { order: 'c' }]

    expect(keyAt(items, 0) < 'a').toBe(true)
    const mid = keyAt(items, 1)
    expect(mid > 'a' && mid < 'c').toBe(true)
    expect(keyAt(items, 9) > 'c').toBe(true)
  })
})

describe('applyOpsLocal', () => {
  const stored = (type: 'note' | 'column', id = makeCardId()) =>
    ({ ...newCard(type, { boardId: board, id }), rev: 1, createdAt: 0, updatedAt: 0, deletedAt: null }) as Card

  it('mirrors create, update, move and delete, and restores what it deleted', () => {
    const note = stored('note')
    const column = stored('column')
    const cards = new Map([[note.id, note], [column.id, column]])

    const moved = applyOpsLocal(cards, [{ _tag: 'move', id: note.id, rev: 1, to: { boardId: board, columnId: column.id } }], 5)
    const inColumn = moved.get(note.id)!
    expect(inColumn.columnId).toBe(column.id)
    expect(inColumn.order).not.toBe('')

    const edited = applyOpsLocal(moved, [{ _tag: 'update', id: note.id, rev: 1, set: { x: 9, content: { doc: { type: 'doc' } } } }], 6)
    expect((edited.get(note.id) as CardOf<'note'>).content.markdown).toBe('')
    expect(edited.get(note.id)!.x).toBe(9)

    const deleted = applyOpsLocal(edited, [{ _tag: 'delete', id: column.id, rev: 1 }])
    expect(deleted.has(column.id)).toBe(false)
    expect(deleted.has(note.id)).toBe(false)

    const back = applyOpsLocal(deleted, [{ _tag: 'restore', id: column.id, rev: 1 }])
    expect(back.get(column.id)!.deletedAt).toBeNull()
  })
})
