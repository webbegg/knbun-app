import type { Card } from '#layers/boards/shared/card'
import { newCard, newLine } from '#layers/boards/shared/defaults'
import { type CardId, makeCardId } from '#layers/boards/shared/ids'
import { describe, expect, it } from 'vitest'
import { shallowRef } from 'vue'
import { createCanvasController } from './controller'

const BOARD = makeCardId()

const stored = (c: ReturnType<typeof newCard> | ReturnType<typeof newLine>): Card => ({ ...c, rev: 1, createdAt: 0, updatedAt: 0, deletedAt: null } as Card)
const note = (x: number, y: number) => stored({ ...newCard('note', { boardId: BOARD }), x, y, w: 100, h: 100 })

describe('canvas controller: lines', () => {
  it('spring-loading leaves a line end where the card was before the drag', () => {
    const a = note(0, 0)
    const b = note(400, 0)
    const ab = stored(newLine(BOARD, { _tag: 'card', id: a.id }, { _tag: 'card', id: b.id }))
    const cards = shallowRef<ReadonlyArray<Card>>([a, b, ab])
    const c = createCanvasController({ boardId: BOARD, cards, apply: () => {} })
    c.drag.value = { ids: [a.id], origin: new Map(), dx: 1000, dy: 500, guides: [], target: null, duplicate: false }
    const update = c.moveToBoardOps('target' as CardId, [a.id]).find(op => op._tag === 'update')!
    expect(update).toMatchObject({ id: ab.id, set: { content: { from: { _tag: 'point', x: 50, y: 50 } } } })
  })

  it('cards that delete themselves (an emptied note) take their lines along', () => {
    const a = note(0, 0)
    const b = note(400, 0)
    const ab = stored(newLine(BOARD, { _tag: 'card', id: a.id }, { _tag: 'card', id: b.id }))
    const applied: Array<unknown> = []
    const c = createCanvasController({ boardId: BOARD, cards: shallowRef([a, b, ab]), apply: ops => applied.push(...ops) })
    c.deleteCards([a.id])
    expect(applied).toEqual([{ _tag: 'delete', id: a.id, rev: 1 }, { _tag: 'delete', id: ab.id, rev: 1 }])
  })
})
