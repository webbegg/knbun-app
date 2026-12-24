import type { CardId } from '#layers/boards/shared/ids'
import { describe, expect, it } from 'vitest'
import { rectFromPoints } from './geometry'
import { marqueeSelect, toggle, union } from './selection'

const id = (s: string) => s as CardId
const items = [
  { id: id('a'), rect: { x: 0, y: 0, w: 100, h: 100 } },
  { id: id('b'), rect: { x: 150, y: 0, w: 100, h: 100 } },
  { id: id('c'), rect: { x: 600, y: 600, w: 100, h: 100 } }
]

describe('selection', () => {
  it('marquee selects the intersecting cards', () => {
    expect(marqueeSelect(items, rectFromPoints({ x: 50, y: 50 }, { x: 160, y: 10 }))).toEqual(new Set(['a', 'b']))
    expect(marqueeSelect(items, rectFromPoints({ x: 300, y: 300 }, { x: 400, y: 400 }))).toEqual(new Set())
  })

  it('Shift toggles a card in and out', () => {
    const s = toggle(new Set([id('a')]), id('b'))
    expect(s).toEqual(new Set(['a', 'b']))
    expect(toggle(s, id('a'))).toEqual(new Set(['b']))
  })

  it('Shift+marquee adds to the selection', () => {
    expect(union(new Set([id('c')]), new Set([id('a')]))).toEqual(new Set(['c', 'a']))
  })
})
