import type { Card, CardOf } from '#layers/boards/shared/card'
import { newCard, newLine } from '#layers/boards/shared/defaults'
import { type CardId, makeCardId } from '#layers/boards/shared/ids'
import { describe, expect, it } from 'vitest'
import { bendFor, deleteWithLines, exitPoint, lineGeometry, moveWithLines, translateLine } from './lines'

const BOARD = makeCardId()

const stored = (c: ReturnType<typeof newCard> | ReturnType<typeof newLine>): Card => ({ ...c, rev: 1, createdAt: 0, updatedAt: 0, deletedAt: null } as Card)
const note = (x: number, y: number) => stored({ ...newCard('note', { boardId: BOARD }), x, y, w: 100, h: 100 })
const rects = (cards: ReadonlyArray<Card>) => (id: CardId) => {
  const c = cards.find(k => k.id === id)
  return c ? { x: c.x, y: c.y, w: c.w, h: c.h } : null
}

describe('line geometry', () => {
  it('exitPoint: where the ray from a rect\'s center toward a point leaves it (plus a gap)', () => {
    const r = { x: 0, y: 0, w: 100, h: 50 }
    expect(exitPoint(r, { x: 500, y: 25 }, 0)).toEqual({ x: 100, y: 25 })
    expect(exitPoint(r, { x: 50, y: -300 }, 6)).toEqual({ x: 50, y: -6 })
    // a point inside the rect: the center (overlapping cards)
    expect(exitPoint(r, { x: 60, y: 30 }, 0)).toEqual({ x: 50, y: 25 })
  })

  it('a straight line between two cards starts and ends at their edges', () => {
    const a = note(0, 0)
    const b = note(400, 0)
    const line = stored(newLine(BOARD, { _tag: 'card', id: a.id }, { _tag: 'card', id: b.id })) as CardOf<'line'>
    const g = lineGeometry(line, rects([a, b]))!
    expect(g.from).toEqual({ x: 106, y: 50 })
    expect(g.to).toEqual({ x: 394, y: 50 })
    expect(g.mid).toEqual({ x: 250, y: 50 })
    expect(g.path.startsWith('M106 50 Q')).toBe(true)
    expect(g.arrowEnd).not.toBeNull()
    expect(g.arrowStart).toBeNull()
  })

  it('a bent line passes through its bend handle, and bendFor inverts it', () => {
    const line = stored(newLine(BOARD, { _tag: 'point', x: 0, y: 0 }, { _tag: 'point', x: 200, y: 0 }, { content: { bend: 50 } })) as CardOf<'line'>
    const g = lineGeometry(line, () => null)!
    // the curve's middle (t = 0.5) is the handle
    const t = 0.5
    const at = {
      x: (1 - t) ** 2 * g.from.x + 2 * (1 - t) * t * g.control.x + t ** 2 * g.to.x,
      y: (1 - t) ** 2 * g.from.y + 2 * (1 - t) * t * g.control.y + t ** 2 * g.to.y
    }
    expect(at.x).toBeCloseTo(g.mid.x)
    expect(at.y).toBeCloseTo(g.mid.y)
    expect(Math.abs(g.mid.y)).toBeCloseTo(50)
    expect(bendFor(line, () => null, g.mid)).toBeCloseTo(50)
    expect(bendFor(line, () => null, { x: 100, y: 0 })).toBe(0)
  })

  it('the bounds cover the whole curve', () => {
    const line = stored(newLine(BOARD, { _tag: 'point', x: 0, y: 0 }, { _tag: 'point', x: 200, y: 0 }, { content: { bend: -80 } })) as CardOf<'line'>
    const g = lineGeometry(line, () => null)!
    expect(g.bounds.x).toBeLessThanOrEqual(0)
    expect(g.bounds.x + g.bounds.w).toBeGreaterThanOrEqual(200)
    expect(g.bounds.y).toBeLessThanOrEqual(Math.min(0, g.mid.y))
    expect(g.bounds.y + g.bounds.h).toBeGreaterThanOrEqual(Math.max(0, g.mid.y))
  })

  it('a line to a card that isn\'t on the board is not drawn', () => {
    const a = note(0, 0)
    const line = stored(newLine(BOARD, { _tag: 'card', id: a.id }, { _tag: 'card', id: 'gone' as CardId })) as CardOf<'line'>
    expect(lineGeometry(line, rects([a]))).toBeNull()
  })
})

const column = (x: number, y: number) => stored({ ...newCard('column', { boardId: BOARD }), x, y, w: 300, h: 400 })
const inColumn = (col: Card) => stored({ ...newCard('note', { boardId: BOARD }), columnId: col.id, order: 'a', x: 0, y: 0, w: 100, h: 100 })

describe('line ops: columns and drags', () => {
  it('moving a column moves the cards in it: their lines are handled like theirs', () => {
    const col = column(0, 0)
    const child = inColumn(col)
    const b = note(600, 0)
    const line = stored(newLine(BOARD, { _tag: 'card', id: child.id }, { _tag: 'card', id: b.id }))
    const ops = moveWithLines([col, child, b, line], [col.id], 'target' as CardId, rects([col, child, b]))
    expect(ops.map(op => op._tag)).toEqual(['move', 'update'])
    // the end left behind sits where the card was drawn: its column
    expect(ops[1]).toMatchObject({ id: line.id, set: { content: { from: { _tag: 'point', x: 150, y: 200 } } } })
  })

  it('a line goes along when all its cards move, selected or not', () => {
    const a = note(0, 0)
    const b = note(400, 0)
    const ab = stored(newLine(BOARD, { _tag: 'card', id: a.id }, { _tag: 'card', id: b.id }))
    const ops = moveWithLines([a, b, ab], [a.id, b.id], 'target' as CardId, rects([a, b]))
    expect(ops.filter(op => op._tag === 'move').map(op => op.id).sort()).toEqual([a.id, b.id, ab.id].sort())
    expect(ops.some(op => op._tag === 'update')).toBe(false)
  })

  it('deleting a column takes the lines of the cards in it', () => {
    const col = column(0, 0)
    const child = inColumn(col)
    const b = note(600, 0)
    const line = stored(newLine(BOARD, { _tag: 'card', id: child.id }, { _tag: 'card', id: b.id }))
    expect(deleteWithLines([col, child, b, line], [col.id]).map(op => op.id)).toEqual([col.id, line.id])
  })
})

describe('line ops', () => {
  it('translateLine moves free ends only', () => {
    const a = note(0, 0)
    const line = stored(newLine(BOARD, { _tag: 'card', id: a.id }, { _tag: 'point', x: 300, y: 300 })) as CardOf<'line'>
    expect(translateLine(line, 10, -5)).toMatchObject({ from: { _tag: 'card', id: a.id }, to: { _tag: 'point', x: 310, y: 295 } })
    const attached = stored(newLine(BOARD, { _tag: 'card', id: a.id }, { _tag: 'card', id: a.id })) as CardOf<'line'>
    expect(translateLine(attached, 10, 10)).toBeNull()
  })

  it('deleting cards takes their lines along (once)', () => {
    const a = note(0, 0)
    const b = note(400, 0)
    const ab = stored(newLine(BOARD, { _tag: 'card', id: a.id }, { _tag: 'card', id: b.id }))
    const free = stored(newLine(BOARD, { _tag: 'point', x: 0, y: 0 }, { _tag: 'point', x: 1, y: 1 }))
    const ops = deleteWithLines([a, b, ab, free], [a.id, ab.id])
    expect(ops.map(op => op.id)).toEqual([a.id, ab.id])
    expect(deleteWithLines([a, b, ab, free], [b.id]).map(op => op.id)).toEqual([b.id, ab.id])
  })

  it('moving cards to another board: lines go along when all their cards do, else that end stays where the card was', () => {
    const a = note(0, 0)
    const b = note(400, 0)
    const c = note(800, 0)
    const ab = stored(newLine(BOARD, { _tag: 'card', id: a.id }, { _tag: 'card', id: b.id }))
    const bc = stored(newLine(BOARD, { _tag: 'card', id: b.id }, { _tag: 'card', id: c.id }))
    const target = 'target' as CardId
    const ops = moveWithLines([a, b, c, ab, bc], [a.id, b.id, ab.id, bc.id], target, rects([a, b, c]))
    expect(ops.filter(op => op._tag === 'move').map(op => op.id).sort()).toEqual([a.id, b.id, ab.id].sort())
    const update = ops.find(op => op._tag === 'update')!
    expect(update).toMatchObject({ id: bc.id, set: { content: { from: { _tag: 'point', x: 450, y: 50 }, to: { _tag: 'card', id: c.id } } } })
  })
})
