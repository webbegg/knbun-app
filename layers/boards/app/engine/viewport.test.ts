import { describe, expect, it } from 'vitest'
import { boundsOf } from './geometry'
import { fitBounds, IDENTITY, MAX_ZOOM, openingViewport, toScreen, toWorld, visibleRect, zoomAt } from './viewport'

describe('viewport', () => {
  it('zoom keeps the world point under the cursor fixed', () => {
    const v = { x: 30, y: -20, k: 0.8 }
    const cursor = { x: 412, y: 233 }
    const before = toWorld(v, cursor)
    for (const factor of [1.25, 0.5, 3]) {
      const z = zoomAt(v, cursor, factor)
      const after = toWorld(z, cursor)
      expect(after.x).toBeCloseTo(before.x, 6)
      expect(after.y).toBeCloseTo(before.y, 6)
    }
  })

  it('clamps zoom', () => {
    expect(zoomAt({ x: 0, y: 0, k: 1 }, { x: 0, y: 0 }, 100).k).toBe(MAX_ZOOM)
  })

  it('fit computes the bounds of all cards with padding and centers them', () => {
    const bounds = boundsOf([{ x: 100, y: 100, w: 200, h: 100 }, { x: 1900, y: 900, w: 100, h: 100 }])!
    expect(bounds).toEqual({ x: 100, y: 100, w: 1900, h: 900 })
    const size = { w: 1000, h: 800 }
    const v = fitBounds(bounds, size, 50)
    const tl = toScreen(v, { x: bounds.x, y: bounds.y })
    const br = toScreen(v, { x: bounds.x + bounds.w, y: bounds.y + bounds.h })
    expect(tl.x).toBeGreaterThanOrEqual(50 - 1e-6)
    expect(br.x).toBeLessThanOrEqual(950 + 1e-6)
    expect(tl.y).toBeGreaterThanOrEqual(50 - 1e-6)
    expect((tl.x + br.x) / 2).toBeCloseTo(500)
    expect((tl.y + br.y) / 2).toBeCloseTo(400)
  })

  it('fit shows all of a very large board (thousands of cards)', () => {
    const bounds = { x: 0, y: 0, w: 40_000, h: 24_000 }
    const v = fitBounds(bounds, { w: 1300, h: 800 })
    expect(toScreen(v, { x: bounds.w, y: bounds.h }).x).toBeLessThanOrEqual(1300)
    expect(toScreen(v, { x: bounds.w, y: bounds.h }).y).toBeLessThanOrEqual(800)
  })

  it('fit never zooms in past 100%', () => {
    expect(fitBounds({ x: 0, y: 0, w: 10, h: 10 }, { w: 1000, h: 1000 }).k).toBe(1)
  })

  it('visibleRect is the world area on screen', () => {
    expect(visibleRect({ x: -100, y: -50, k: 2 }, { w: 400, h: 200 })).toEqual({ x: 50, y: 25, w: 200, h: 100 })
  })

  // A board opens framing its content (cards could be anywhere, e.g. made over MCP).
  describe('openingViewport', () => {
    const size = { w: 1200, h: 700 }
    it('keeps 100% at the origin when everything is already in the safe area', () => {
      expect(openingViewport([{ x: 40, y: 80, w: 280, h: 100 }], size)).toEqual(IDENTITY)
      expect(openingViewport([], size)).toEqual(IDENTITY)
    })
    it('fits content that is off-screen or under the header', () => {
      const v = openingViewport([{ x: -40, y: 10, w: 280, h: 100 }, { x: 900, y: 400, w: 280, h: 100 }], size)
      expect(v.k).toBeLessThanOrEqual(1)
      const tl = { x: -40 * v.k + v.x, y: 10 * v.k + v.y }
      expect(tl.x).toBeGreaterThanOrEqual(0)
      expect(tl.y).toBeGreaterThanOrEqual(56)
    })
    it('a huge board opens at 100% on its top-left corner instead of an unreadable overview', () => {
      const v = openingViewport([{ x: 5000, y: 3000, w: 15000, h: 3000 }], size)
      expect(v.k).toBe(1)
      expect({ x: 5000 + v.x, y: 3000 + v.y }).toEqual({ x: 40, y: 96 })
    })
  })
})
