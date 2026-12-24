import type { Card } from '#layers/boards/shared/card'
import { newCard } from '#layers/boards/shared/defaults'
import { makeCardId } from '#layers/boards/shared/ids'
import { describe, expect, it } from 'vitest'
import { computed, ref } from 'vue'
import { createCanvasController } from './controller'

const BOARD = makeCardId()

const grid = (n: number): Array<Card> =>
  Array.from({ length: n }, (_, i) => ({ ...newCard('note', { boardId: BOARD, x: (i % 50) * 300, y: Math.floor(i / 50) * 300 }), rev: 1, createdAt: 0, updatedAt: 0, deletedAt: null }) as Card)

// Panning must not hand the renderer a new card list every frame when nothing entered or left.
describe('culling', () => {
  it('keeps the same visible list while panning without membership changes', () => {
    const cards = ref(grid(500))
    const c = createCanvasController({ boardId: BOARD, cards: computed(() => cards.value), apply: () => {} })
    c.size.value = { w: 1200, h: 700 }
    c.viewport.value = { x: 0, y: 0, k: 0.1 } // everything visible
    const first = c.visibleCards.value
    expect(first).toHaveLength(500)
    c.viewport.value = { x: 3, y: 2, k: 0.1 }
    expect(c.visibleCards.value).toBe(first)
  })

  it('returns a new list when cards enter or leave the view', () => {
    const cards = ref(grid(500))
    const c = createCanvasController({ boardId: BOARD, cards: computed(() => cards.value), apply: () => {} })
    c.size.value = { w: 1200, h: 700 }
    const first = c.visibleCards.value
    c.viewport.value = { x: -6000, y: 0, k: 1 }
    expect(c.visibleCards.value).not.toBe(first)
    expect(c.visibleCards.value.map(x => x.id)).not.toEqual(first.map(x => x.id))
  })
})
