import type { Card } from '#layers/boards/shared/card'
import { newCard } from '#layers/boards/shared/defaults'
import { makeCardId } from '#layers/boards/shared/ids'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { shallowRef } from 'vue'
import { createCanvasController } from './controller'

const BOARD = makeCardId()
const card = (): Card => ({ ...newCard('note', { boardId: BOARD }), x: 0, y: 0, w: 200, h: 100, rev: 1, createdAt: 0, updatedAt: 0, deletedAt: null } as Card)

/** The engine only needs `window` as an event target for its pointer sessions. */
let win: EventTarget
const pointer = (type: string, clientX: number) => win.dispatchEvent(Object.assign(new Event(type), { clientX, clientY: 0 }))
const press = (clientX: number) => ({ clientX, clientY: 0, stopPropagation: () => {}, preventDefault: () => {} }) as unknown as PointerEvent

beforeEach(() => {
  win = new EventTarget()
  vi.stubGlobal('window', win)
})
afterEach(() => {
  vi.unstubAllGlobals()
})

const setup = () => {
  const c = card()
  const applied: Array<unknown> = []
  const canvas = createCanvasController({ boardId: BOARD, cards: shallowRef([c]), apply: ops => applied.push(...ops) })
  return { c, canvas, applied }
}

describe('canvas controller: window pointer sessions', () => {
  it('a resize commits one update on pointerup', () => {
    const { c, canvas, applied } = setup()
    canvas.startResize(press(0), c)
    pointer('pointermove', 50)
    expect(canvas.resizing.get(c.id)).toBe(250)
    pointer('pointerup', 50)
    expect(canvas.resizing.size).toBe(0)
    expect(applied).toMatchObject([{ _tag: 'update', id: c.id, set: { w: 250 } }])
  })

  it('pointercancel ends a resize without committing, and stops listening', () => {
    const { c, canvas, applied } = setup()
    canvas.startResize(press(0), c)
    pointer('pointermove', 50)
    pointer('pointercancel', 50)
    expect(canvas.resizing.size).toBe(0)
    expect(applied).toEqual([])
    pointer('pointermove', 90)
    expect(canvas.resizing.size).toBe(0)
  })

  it('dispose removes the window listeners of a session in progress', () => {
    const { c, canvas, applied } = setup()
    canvas.startResize(press(0), c)
    pointer('pointermove', 50)
    canvas.dispose()
    expect(canvas.resizing.size).toBe(0)
    pointer('pointermove', 90)
    pointer('pointerup', 90)
    expect(canvas.resizing.size).toBe(0)
    expect(applied).toEqual([])
  })

  it('dispose flushes through onDispose once', () => {
    const onDispose = vi.fn()
    const canvas = createCanvasController({ boardId: BOARD, cards: shallowRef([]), apply: () => {} }, { onDispose })
    canvas.dispose()
    canvas.dispose()
    expect(onDispose).toHaveBeenCalledTimes(1)
  })
})
