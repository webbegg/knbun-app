import type { Rect } from './geometry'

export interface Guide {
  readonly axis: 'x' | 'y'
  /** World coordinate of the guide line. */
  readonly at: number
  readonly from: number
  readonly to: number
}

export const SNAP_PX = 6

const xs = (r: Rect) => [r.x, r.x + r.w / 2, r.x + r.w]
const ys = (r: Rect) => [r.y, r.y + r.h / 2, r.y + r.h]

/**
 * Snaps a moving rect to the edges and centers of `others` within `threshold` (world units).
 * Returns the correction to add and the guides to draw.
 */
export const snapRect = (moving: Rect, others: ReadonlyArray<Rect>, threshold = SNAP_PX) => {
  let bestX: { d: number, at: number } | null = null
  let bestY: { d: number, at: number } | null = null
  for (const o of others) {
    for (const a of xs(moving)) for (const b of xs(o)) {
      const d = b - a
      if (Math.abs(d) <= threshold && (!bestX || Math.abs(d) < Math.abs(bestX.d))) bestX = { d, at: b }
    }
    for (const a of ys(moving)) for (const b of ys(o)) {
      const d = b - a
      if (Math.abs(d) <= threshold && (!bestY || Math.abs(d) < Math.abs(bestY.d))) bestY = { d, at: b }
    }
  }
  const dx = bestX?.d ?? 0
  const dy = bestY?.d ?? 0
  const snapped = { x: moving.x + dx, y: moving.y + dy, w: moving.w, h: moving.h }
  const guides: Array<Guide> = []
  if (bestX) {
    const line = others.filter(o => xs(o).some(v => Math.abs(v - bestX!.at) < 0.5))
    const top = Math.min(snapped.y, ...line.map(o => o.y))
    const bottom = Math.max(snapped.y + snapped.h, ...line.map(o => o.y + o.h))
    guides.push({ axis: 'x', at: bestX.at, from: top, to: bottom })
  }
  if (bestY) {
    const line = others.filter(o => ys(o).some(v => Math.abs(v - bestY!.at) < 0.5))
    const left = Math.min(snapped.x, ...line.map(o => o.x))
    const right = Math.max(snapped.x + snapped.w, ...line.map(o => o.x + o.w))
    guides.push({ axis: 'y', at: bestY.at, from: left, to: right })
  }
  return { dx, dy, guides }
}
