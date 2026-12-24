import { describe, expect, it } from 'vitest'
import { snapRect } from './snap'

const other = { x: 100, y: 100, w: 200, h: 100 }

describe('snapping', () => {
  it('snaps left edge to left edge within 6px', () => {
    const r = snapRect({ x: 104, y: 400, w: 50, h: 50 }, [other])
    expect(r.dx).toBe(-4)
    expect(r.guides.find(g => g.axis === 'x')?.at).toBe(100)
  })

  it('snaps centers', () => {
    const r = snapRect({ x: 500, y: 128, w: 50, h: 50 }, [other])
    // moving center y = 153, other center y = 150
    expect(r.dy).toBe(-3)
    expect(r.guides.find(g => g.axis === 'y')?.at).toBe(150)
  })

  it('snaps right edge to left edge', () => {
    expect(snapRect({ x: 45, y: 400, w: 50, h: 50 }, [other]).dx).toBe(5)
  })

  it('does not snap beyond the threshold', () => {
    const r = snapRect({ x: 107, y: 400, w: 50, h: 50 }, [other])
    expect(r.dx).toBe(0)
    expect(r.guides).toEqual([])
  })
})
