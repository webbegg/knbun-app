import type { CardType, ContentOf, LineEnd, NewCard } from './card'
import { type CardId, makeCardId } from './ids'

/** Default size of a fresh card per type (world units = px at 100% zoom). */
export const DEFAULT_SIZE: Record<CardType, { readonly w: number, readonly h: number }> = {
  note: { w: 280, h: 120 },
  board: { w: 120, h: 132 },
  column: { w: 300, h: 400 },
  todo: { w: 280, h: 160 },
  line: { w: 200, h: 0 },
  ref: { w: 240, h: 72 }
}

export const EMPTY_DOC = { type: 'doc', content: [{ type: 'paragraph' }] } as const

export const DEFAULT_CONTENT: { readonly [T in CardType]: ContentOf<T> } = {
  note: { doc: EMPTY_DOC, markdown: '', text: '' },
  board: { title: 'New board', icon: null },
  column: { title: '', collapsed: false },
  todo: { title: '', items: [] },
  line: { from: { _tag: 'point', x: 0, y: 0 }, to: { _tag: 'point', x: 200, y: 0 }, bend: 0, arrowStart: false, arrowEnd: true, dashed: false, label: '' },
  // The canvas only makes refs from the picker, which sets the target; an empty one is refused.
  ref: { kind: 'issue', targetId: '' }
}

export interface NewCardOptions<T extends CardType> {
  readonly boardId: CardId
  readonly x?: number
  readonly y?: number
  readonly z?: number
  readonly columnId?: CardId | null
  readonly order?: string
  readonly id?: CardId
  readonly content?: Partial<ContentOf<T>>
}

/**
 * A new line from `from` to `to` (an arrow at `to` by default). Its placement is the box around
 * its free ends, or `bounds` (e.g. around the cards it connects).
 */
export const newLine = (
  boardId: CardId,
  from: LineEnd,
  to: LineEnd,
  options: { readonly id?: CardId, readonly z?: number, readonly bounds?: { x: number, y: number, w: number, h: number }, readonly content?: Partial<ContentOf<'line'>> } = {}
): Extract<NewCard, { type: 'line' }> => {
  const points = [from, to].flatMap(end => (end._tag === 'point' ? [end] : []))
  const xs = points.map(p => p.x)
  const ys = points.map(p => p.y)
  const box = options.bounds ?? (points.length
    ? { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) }
    : { x: 0, y: 0, w: 0, h: 0 })
  return {
    id: options.id ?? makeCardId(),
    type: 'line',
    boardId,
    columnId: null,
    order: '',
    ...box,
    z: options.z ?? 0,
    color: null,
    content: { ...DEFAULT_CONTENT.line, ...options.content, from, to }
  }
}

/** A new card of `type` with its defaults, centered on (x, y). */
export const newCard = <T extends CardType>(type: T, options: NewCardOptions<T>): Extract<NewCard, { type: T }> => {
  const { w, h } = DEFAULT_SIZE[type]
  return {
    id: options.id ?? makeCardId(),
    type,
    boardId: options.boardId,
    columnId: options.columnId ?? null,
    order: options.order ?? '',
    x: Math.round((options.x ?? 0) - w / 2),
    y: Math.round((options.y ?? 0) - h / 2),
    w,
    h,
    z: options.z ?? 0,
    color: null,
    content: { ...DEFAULT_CONTENT[type], ...options.content }
  } as Extract<NewCard, { type: T }>
}
