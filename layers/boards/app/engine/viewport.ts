import type { Point, Rect } from './geometry'

/** screen = world * k + (x, y) */
export interface Viewport {
  readonly x: number
  readonly y: number
  readonly k: number
}

/** Low enough to fit a board of thousands of cards on one screen. */
export const MIN_ZOOM = 0.02
export const MAX_ZOOM = 4
export const IDENTITY: Viewport = { x: 0, y: 0, k: 1 }

export const clampZoom = (k: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, k))

export const toScreen = (v: Viewport, p: Point): Point => ({ x: p.x * v.k + v.x, y: p.y * v.k + v.y })
export const toWorld = (v: Viewport, p: Point): Point => ({ x: (p.x - v.x) / v.k, y: (p.y - v.y) / v.k })

/** Zooms by `factor` keeping the world point under `screenPoint` fixed. */
export const zoomAt = (v: Viewport, screenPoint: Point, factor: number): Viewport => {
  const k = clampZoom(v.k * factor)
  const world = toWorld(v, screenPoint)
  return { k, x: screenPoint.x - world.x * k, y: screenPoint.y - world.y * k }
}

/** Centers `bounds` in a `size` screen with `padding`, never zooming in past 100%. */
export const fitBounds = (bounds: Rect | null, size: { w: number, h: number }, padding = 80): Viewport => {
  if (!bounds || size.w <= 0 || size.h <= 0) return IDENTITY
  const k = clampZoom(Math.min(1, (size.w - padding * 2) / Math.max(bounds.w, 1), (size.h - padding * 2) / Math.max(bounds.h, 1)))
  return {
    k,
    x: size.w / 2 - (bounds.x + bounds.w / 2) * k,
    y: size.h / 2 - (bounds.y + bounds.h / 2) * k
  }
}

/** Screen band at the top covered by the breadcrumbs/toolbar header. */
export const HEADER_PX = 56

/**
 * Where a board opens (no remembered viewport). 100% at the origin when every card is
 * already in the safe area (below the header); otherwise the content framed below the
 * header, or, when that would mean zooming out past 50%, its top-left corner at 100%.
 */
export const openingViewport = (rects: ReadonlyArray<Rect>, size: { w: number, h: number }): Viewport => {
  if (rects.length === 0 || size.w <= 0 || size.h <= 0) return IDENTITY
  const minX = Math.min(...rects.map(r => r.x))
  const minY = Math.min(...rects.map(r => r.y))
  const maxX = Math.max(...rects.map(r => r.x + r.w))
  const maxY = Math.max(...rects.map(r => r.y + r.h))
  if (minX >= 0 && minY >= HEADER_PX && maxX <= size.w && maxY <= size.h) return IDENTITY
  const bounds = { x: minX, y: minY, w: maxX - minX, h: maxY - minY }
  const band = { w: size.w, h: size.h - HEADER_PX }
  const fitted = fitBounds(bounds, band, 40)
  if (fitted.k >= 0.5) return { ...fitted, y: fitted.y + HEADER_PX }
  return { k: 1, x: 40 - minX, y: HEADER_PX + 40 - minY }
}

/** The world rectangle visible through a `size` screen. */
export const visibleRect = (v: Viewport, size: { w: number, h: number }): Rect => {
  const tl = toWorld(v, { x: 0, y: 0 })
  return { x: tl.x, y: tl.y, w: size.w / v.k, h: size.h / v.k }
}
