import type { Card } from '#layers/boards/shared/card'
import { newCard } from '#layers/boards/shared/defaults'
import { type CardId, makeCardId } from '#layers/boards/shared/ids'
import { applyOpsLocal } from '#layers/boards/shared/local'
import type { Op } from '#layers/boards/shared/ops'
import { describe, expect, it } from 'vitest'
import { History, inverseOf } from './history'

const BOARD = makeCardId()

const seed = () => {
  const n = newCard('note', { boardId: BOARD, x: 100, y: 100 })
  const card = { ...n, rev: 1, createdAt: 0, updatedAt: 0, deletedAt: null } as Card
  return { id: n.id, cards: new Map<CardId, Card>([[n.id, card]]) }
}

const run = (cards: Map<CardId, Card>, history: History, ops: Array<Op>) => {
  history.push({ forward: ops, inverse: inverseOf(cards, ops) })
  return applyOpsLocal(cards, ops)
}

describe('history', () => {
  it('undo applies the inverse ops; redo reapplies them', () => {
    const { id, cards: start } = seed()
    const h = new History()
    const original = start.get(id)!
    let cards = run(start, h, [{ _tag: 'update', id, rev: 1, set: { x: 500, y: 600 } }])
    expect(cards.get(id)).toMatchObject({ x: 500, y: 600 })
    cards = applyOpsLocal(cards, [...h.undo()!])
    expect(cards.get(id)).toMatchObject({ x: original.x, y: original.y })
    cards = applyOpsLocal(cards, [...h.redo()!])
    expect(cards.get(id)).toMatchObject({ x: 500, y: 600 })
  })

  it('a new op clears redo', () => {
    const { id, cards: start } = seed()
    const h = new History()
    let cards = run(start, h, [{ _tag: 'update', id, rev: 1, set: { x: 1 } }])
    cards = applyOpsLocal(cards, [...h.undo()!])
    expect(h.canRedo).toBe(true)
    run(cards, h, [{ _tag: 'update', id, rev: 1, set: { x: 2 } }])
    expect(h.canRedo).toBe(false)
  })

  it('undoes create, delete and move', () => {
    const { id, cards: start } = seed()
    const h = new History()
    const extra = newCard('note', { boardId: BOARD })
    let cards = run(start, h, [{ _tag: 'create', card: extra }])
    expect(cards.has(extra.id)).toBe(true)
    cards = applyOpsLocal(cards, [...h.undo()!])
    expect(cards.has(extra.id)).toBe(false)

    cards = run(cards, h, [{ _tag: 'delete', id, rev: 1 }])
    expect(cards.has(id)).toBe(false)
    cards = applyOpsLocal(cards, [...h.undo()!])
    expect(cards.has(id)).toBe(true)

    const other = '01900000-0000-7000-8000-000000000001' as CardId
    expect(inverseOf(cards, [{ _tag: 'move', id, rev: 1, to: { boardId: other, columnId: null } }])).toEqual([
      { _tag: 'move', id, rev: 0, to: { boardId: BOARD, columnId: null, x: cards.get(id)!.x, y: cards.get(id)!.y } }
    ])
  })

  it('inverse of several ops runs in reverse order', () => {
    const { id, cards } = seed()
    const inv = inverseOf(cards, [{ _tag: 'update', id, rev: 1, set: { x: 1 } }, { _tag: 'update', id, rev: 1, set: { x: 2 } }])
    expect(inv.map(op => (op._tag === 'update' ? op.set.x : null))).toEqual([1, cards.get(id)!.x])
  })
})
