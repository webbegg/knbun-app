import type { Card, CardOf, LineEnd } from '#layers/boards/shared/card'
import type { CardId } from '#layers/boards/shared/ids'
import type { Op } from '#layers/boards/shared/ops'
import type { Point, Rect } from './geometry'

/** Space between a card's edge and the line attached to it (world px). */
export const LINE_GAP = 6
/** Arrowhead length (world px). */
const HEAD = 12

/** A rect for a card id on the board, or null when the card isn't there (the line isn't drawn). */
export type RectLookup = (id: CardId) => Rect | null

export interface LineGeometry {
  /** Where the drawn line starts and ends (card edges or free points). */
  readonly from: Point
  readonly to: Point
  /** The quadratic Bézier control point. */
  readonly control: Point
  /** The middle of the curve: the bend handle and the label's spot. */
  readonly mid: Point
  /** SVG path of the stroke (stops short of arrowheads). */
  readonly path: string
  readonly arrowStart: string | null
  readonly arrowEnd: string | null
  readonly bounds: Rect
}

const round = (n: number) => Math.round(n * 100) / 100
const fmt = (p: Point) => `${round(p.x)} ${round(p.y)}`
const centerOf = (r: Rect): Point => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 })

/** Where the ray from the center of `r` toward `toward` leaves `r` grown by `gap`; the center if `toward` is inside. */
export const exitPoint = (r: Rect, toward: Point, gap = LINE_GAP): Point => {
  const c = centerOf(r)
  const dx = toward.x - c.x
  const dy = toward.y - c.y
  const hw = r.w / 2 + gap
  const hh = r.h / 2 + gap
  const t = Math.min(dx === 0 ? Infinity : hw / Math.abs(dx), dy === 0 ? Infinity : hh / Math.abs(dy))
  if (!Number.isFinite(t) || t >= 1) return c
  return { x: round(c.x + dx * t), y: round(c.y + dy * t) }
}

interface Resolved {
  readonly point: Point
  readonly rect: Rect | null
}
const resolve = (end: LineEnd, rectOf: RectLookup): Resolved | null => {
  if (end._tag === 'point') return { point: { x: end.x, y: end.y }, rect: null }
  const rect = rectOf(end.id)
  return rect ? { point: centerOf(rect), rect } : null
}

/** The straight path between the ends' centers: its middle and unit normal (the bend direction). */
const chord = (a: Point, b: Point) => {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const len = Math.hypot(dx, dy)
  return { mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, normal: len < 1e-6 ? { x: 0, y: -1 } : { x: -dy / len, y: dx / len } }
}

const arrowhead = (tip: Point, from: Point) => {
  let dx = tip.x - from.x
  let dy = tip.y - from.y
  const len = Math.hypot(dx, dy) || 1
  dx /= len
  dy /= len
  const base = { x: tip.x - dx * HEAD, y: tip.y - dy * HEAD }
  const half = HEAD * 0.45
  return {
    path: `M${fmt(tip)} L${fmt({ x: base.x - dy * half, y: base.y + dx * half })} L${fmt({ x: base.x + dy * half, y: base.y - dx * half })} Z`,
    /** Where the stroke stops, so its end hides under the head. */
    stop: { x: tip.x - dx * HEAD * 0.6, y: tip.y - dy * HEAD * 0.6 }
  }
}

/**
 * How a line is drawn. Its middle sits `bend` px off the straight path between the ends'
 * centers; attached ends start at the card's edge, aimed at that middle.
 */
export const lineGeometry = (line: CardOf<'line'>, rectOf: RectLookup): LineGeometry | null => {
  const a = resolve(line.content.from, rectOf)
  const b = resolve(line.content.to, rectOf)
  if (!a || !b) return null
  const { mid: chordMid, normal } = chord(a.point, b.point)
  const mid = { x: round(chordMid.x + normal.x * line.content.bend), y: round(chordMid.y + normal.y * line.content.bend) }
  const from = a.rect ? exitPoint(a.rect, mid) : a.point
  const to = b.rect ? exitPoint(b.rect, mid) : b.point
  // the curve passes through `mid` at t = 0.5
  const control = { x: round(2 * mid.x - (from.x + to.x) / 2), y: round(2 * mid.y - (from.y + to.y) / 2) }
  const endHead = line.content.arrowEnd ? arrowhead(to, control) : null
  const startHead = line.content.arrowStart ? arrowhead(from, control) : null
  const start = startHead?.stop ?? from
  const end = endHead?.stop ?? to
  const xs = [from.x, to.x, control.x]
  const ys = [from.y, to.y, control.y]
  const x = Math.min(...xs) - HEAD
  const y = Math.min(...ys) - HEAD
  return {
    from,
    to,
    control,
    mid,
    path: `M${fmt(start)} Q${fmt(control)} ${fmt(end)}`,
    arrowStart: startHead?.path ?? null,
    arrowEnd: endHead?.path ?? null,
    bounds: { x, y, w: Math.max(...xs) + HEAD - x, h: Math.max(...ys) + HEAD - y }
  }
}

/** The bend that puts the line's middle closest to `point` (0 when within a few px of straight). */
export const bendFor = (line: CardOf<'line'>, rectOf: RectLookup, point: Point, snap = 8): number => {
  const a = resolve(line.content.from, rectOf)
  const b = resolve(line.content.to, rectOf)
  if (!a || !b) return line.content.bend
  const { mid, normal } = chord(a.point, b.point)
  const bend = Math.round((point.x - mid.x) * normal.x + (point.y - mid.y) * normal.y)
  return Math.abs(bend) < snap ? 0 : bend
}

const attachedIds = (line: CardOf<'line'>) =>
  [line.content.from, line.content.to].flatMap(end => (end._tag === 'card' ? [end.id] : []))

export const isLine = (card: Card): card is CardOf<'line'> => card.type === 'line'

/** The content of `line` with its free ends moved by (dx, dy); null if it has none. */
export const translateLine = (line: CardOf<'line'>, dx: number, dy: number): CardOf<'line'>['content'] | null => {
  const shift = (end: LineEnd): LineEnd => (end._tag === 'point' ? { _tag: 'point', x: Math.round(end.x + dx), y: Math.round(end.y + dy) } : end)
  if (line.content.from._tag === 'card' && line.content.to._tag === 'card') return null
  return { ...line.content, from: shift(line.content.from), to: shift(line.content.to) }
}

/** `ids` plus the cards inside any of them that is a column (they go wherever their column goes). */
const withColumnChildren = (cards: ReadonlyArray<Card>, ids: Iterable<CardId>) => {
  const out = new Set(ids)
  for (const card of cards) if (card.columnId !== null && out.has(card.columnId)) out.add(card.id)
  return out
}

/** Delete ops for `ids` plus every line attached to them or to cards in their columns (each once). */
export const deleteWithLines = (cards: ReadonlyArray<Card>, ids: ReadonlyArray<CardId>): Array<Extract<Op, { _tag: 'delete' }>> => {
  const byId = new Map(cards.map(c => [c.id, c]))
  const doomed = withColumnChildren(cards, ids)
  const out = ids.filter(id => byId.has(id))
  for (const card of cards) {
    if (isLine(card) && !out.includes(card.id) && attachedIds(card).some(id => doomed.has(id))) {
      doomed.add(card.id)
      out.push(card.id)
    }
  }
  return out.map(id => ({ _tag: 'delete', id, rev: byId.get(id)!.rev }))
}

/**
 * Ops that move `ids` to another board (a column takes the cards in it). A line goes along when
 * every card it's attached to does (or it's selected and attached to none); any other line
 * attached to a moving card stays, that end left where the card was drawn.
 */
export const moveWithLines = (
  cards: ReadonlyArray<Card>,
  ids: ReadonlyArray<CardId>,
  boardId: CardId,
  rectOf: RectLookup,
  at: (card: Card) => Point = c => ({ x: c.x, y: c.y })
): Array<Op> => {
  const byId = new Map(cards.map(c => [c.id, c]))
  const selected = new Set(ids)
  const moving = new Set(ids.filter(id => byId.get(id) && !isLine(byId.get(id)!)))
  const carried = withColumnChildren(cards, moving)
  for (const card of cards) {
    if (!isLine(card)) continue
    const attached = attachedIds(card)
    if (attached.length ? attached.every(a => carried.has(a)) : selected.has(card.id)) moving.add(card.id)
  }
  const ops: Array<Op> = [...moving].map((id) => {
    const card = byId.get(id)!
    return { _tag: 'move', id, rev: card.rev, to: { boardId, columnId: null, ...at(card) } }
  })
  for (const card of cards) {
    if (!isLine(card) || moving.has(card.id) || !attachedIds(card).some(id => carried.has(id))) continue
    const leave = (end: LineEnd): LineEnd => {
      if (end._tag !== 'card' || !carried.has(end.id)) return end
      // a card in a column is drawn as its column
      const r = rectOf(byId.get(end.id)?.columnId ?? end.id)
      return r ? { _tag: 'point', ...centerOf(r) } : end
    }
    ops.push({ _tag: 'update', id: card.id, rev: card.rev, set: { content: { ...card.content, from: leave(card.content.from), to: leave(card.content.to) } } })
  }
  return ops
}
