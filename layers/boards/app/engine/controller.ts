import type { Card, CardOf, LineEnd, NewCard } from '#layers/boards/shared/card'
import { newLine } from '#layers/boards/shared/defaults'
import { type CardId, makeCardId } from '#layers/boards/shared/ids'
import type { Op } from '#layers/boards/shared/ops'
import { byOrder, keyBetween } from '#layers/boards/shared/order'
import { computed, type InjectionKey, type Ref, ref, shallowReactive, shallowRef } from 'vue'
import { boundsOf, expand, intersects, type Point, type Rect, rectFromPoints } from './geometry'
import { History, inverseOf } from './history'
import { bendFor, deleteWithLines, isLine, type LineGeometry, lineGeometry, moveWithLines, type RectLookup, translateLine } from './lines'
import { marqueeSelect, toggle, union } from './selection'
import { type Guide, SNAP_PX, snapRect } from './snap'
import { fitBounds, IDENTITY, type Viewport, visibleRect, zoomAt } from './viewport'

/** Zoom below which cards may draw simplified (see `detailed`). */
export const DETAIL_ZOOM = 0.4

/** What the canvas edits: the cards of one board, and a way to apply ops to them. */
export interface CanvasModel {
  readonly boardId: CardId
  /** Every live card on the board (canvas cards and column children). */
  readonly cards: Readonly<Ref<ReadonlyArray<Card>>>
  readonly apply: (ops: ReadonlyArray<Op>) => void
}

export type DropTarget
  = | { readonly kind: 'board' | 'breadcrumb', readonly id: CardId }
    | { readonly kind: 'column', readonly id: CardId, readonly index: number }
    | { readonly kind: 'trash' }

export interface CanvasOptions {
  /** Double-click on empty canvas (world point). */
  readonly onCreateAt?: (point: Point, canvas: CanvasController) => void
  /** Double-click on a card, or Enter with one card selected. */
  readonly onOpen?: (card: Card, canvas: CanvasController) => void
  /** A dragged selection hovered a board tile or breadcrumb for 1s (spring-loading). */
  /** The canvas is going away (after its sessions ended): save what is pending, e.g. the viewport. */
  readonly onDispose?: () => void
  readonly onSpringLoad?: (target: DropTarget & { kind: 'board' | 'breadcrumb' }, ids: ReadonlyArray<CardId>, canvas: CanvasController) => void
  /** Keys the canvas doesn't handle (outside editors), e.g. Cmd+U, Cmd+[. Return true if handled. */
  readonly onKey?: (event: KeyboardEvent, canvas: CanvasController) => boolean | undefined
  /** Something was dropped on the canvas from outside (rail item, desktop files). */
  readonly onExternalDrop?: (event: DragEvent, point: Point, canvas: CanvasController) => void
  /** Paste outside editors. */
  readonly onPaste?: (event: ClipboardEvent, point: Point, canvas: CanvasController) => void
}

interface DragState {
  readonly ids: ReadonlyArray<CardId>
  /** World rect of each dragged card when the drag started. */
  readonly origin: ReadonlyMap<CardId, Rect>
  readonly dx: number
  readonly dy: number
  readonly guides: ReadonlyArray<Guide>
  readonly target: DropTarget | null
  readonly duplicate: boolean
}

interface PointerSession {
  readonly kind: 'card' | 'marquee'
  readonly start: Point
  readonly startWorld: Point
  readonly cardId?: CardId
  readonly shift: boolean
  readonly baseSelection: ReadonlySet<CardId>
  moved: boolean
}

export const CanvasKey: InjectionKey<CanvasController> = Symbol('knbun:canvas')

const DRAG_THRESHOLD = 3
const SPRING_LOAD_MS = 1000

/** Inputs, textareas, contenteditable and editors own the keyboard. */
export const isEditableTarget = (target: EventTarget | null): boolean => {
  const el = target as HTMLElement | null
  if (!el || typeof el.closest !== 'function') return false
  return !!el.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"], [data-editor]')
}

export const createCanvasController = (model: CanvasModel, options: CanvasOptions = {}) => {
  const viewport = shallowRef<Viewport>(IDENTITY)
  const size = shallowRef({ w: 0, h: 0 })
  const selection = shallowRef<ReadonlySet<CardId>>(new Set())
  const drag = shallowRef<DragState | null>(null)
  const marquee = shallowRef<Rect | null>(null)
  const editingId = ref<CardId | null>(null)
  const spaceDown = ref(false)
  const measured = shallowReactive(new Map<CardId, { w: number, h: number }>())
  /** Live width while a card is being resized (committed as one op on release). */
  const resizing = shallowReactive(new Map<CardId, number>())
  /** Live content of a line whose end or bend is being dragged (committed as one op on release). */
  const lineEdit = shallowRef<{ readonly id: CardId, readonly content: CardOf<'line'>['content'] } | null>(null)
  /** The line being drawn from a card's connector handle (not saved yet). */
  const draftLine = shallowRef<CardOf<'line'> | null>(null)
  /** The card a dragged line end would attach to. */
  const connectTarget = shallowRef<CardId | null>(null)
  let lastPointer: Point | null = null
  const history = new History()
  let root: HTMLElement | null = null
  let setTransform: (v: Viewport, animate: boolean) => void = (v) => {
    viewport.value = v
  }
  let session: PointerSession | null = null
  /** Ends of the window sessions in progress (resize, line handles): `dispose` runs them. */
  const sessionEnds = new Set<() => void>()
  let disposed = false
  let springTimer: ReturnType<typeof setTimeout> | null = null
  let springKey = ''

  const cardMap = computed(() => new Map(model.cards.value.map(c => [c.id, c])))
  const topLevel = computed(() => model.cards.value.filter(c => c.columnId === null))
  const baseRect = (card: Card): Rect => ({ x: card.x, y: card.y, w: resizing.get(card.id) ?? card.w, h: measured.get(card.id)?.h ?? card.h })
  const dragOffsetOf = (id: CardId) => {
    const d = drag.value
    // Alt+drag moves the originals visually; on drop the copies land there and the originals stay.
    return d && d.ids.includes(id) ? { dx: d.dx, dy: d.dy } : null
  }

  // ---- lines ------------------------------------------------------------------

  const lines = computed(() => topLevel.value.filter(isLine))
  /** Everything on the canvas except lines (drawn as cards). */
  const plainCards = computed(() => topLevel.value.filter(c => !isLine(c)))
  /** Where a line end attached to `id` is drawn: the card as it is now (dragged too), or the column it sits in. */
  const anchorRectWith = (withDrag: boolean): RectLookup => (id) => {
    let card = cardMap.value.get(id)
    if (card && card.columnId !== null) card = cardMap.value.get(card.columnId)
    if (!card || isLine(card) || card.columnId !== null) return null
    const r = baseRect(card)
    const o = withDrag ? dragOffsetOf(card.id) : null
    return o ? { ...r, x: r.x + o.dx, y: r.y + o.dy } : r
  }
  const anchorRect = anchorRectWith(true)
  /** Where cards are without the drag in progress (where a moved card was). */
  const restRect = anchorRectWith(false)
  const liveLine = (line: CardOf<'line'>): CardOf<'line'> => {
    const edit = lineEdit.value
    if (edit?.id === line.id) return { ...line, content: edit.content }
    const o = dragOffsetOf(line.id)
    const moved = o ? translateLine(line, o.dx, o.dy) : null
    return moved ? { ...line, content: moved } : line
  }
  /** How every drawable line on the board is drawn (lines to cards that aren't here are left out). */
  const lineGeoms = computed(() => {
    const out = new Map<CardId, LineGeometry>()
    for (const line of lines.value) {
      const g = lineGeometry(liveLine(line), anchorRect)
      if (g) out.set(line.id, g)
    }
    return out
  })
  const draftGeom = computed(() => (draftLine.value ? lineGeometry(draftLine.value, anchorRect) : null))
  const boxOf = (r: Rect) => ({ x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.w), h: Math.round(r.h) })
  /** An update that gives `line` new content (and the box around it). */
  const lineUpdate = (line: CardOf<'line'>, content: CardOf<'line'>['content']): Op => {
    const latest = (cardMap.value.get(line.id) as CardOf<'line'> | undefined) ?? line
    const g = lineGeometry({ ...latest, content }, anchorRect)
    return { _tag: 'update', id: latest.id, rev: latest.rev, set: { content, ...(g ? boxOf(g.bounds) : {}) } }
  }

  const rectOf = (card: Card): Rect => (isLine(card) ? (lineGeoms.value.get(card.id)?.bounds ?? baseRect(card)) : baseRect(card))

  /**
   * Cards to render: on screen (with a margin) plus anything selected, dragged or edited.
   * Returns the previous array when the same cards are visible, so panning doesn't make
   * the renderer re-diff every card each frame.
   */
  let lastVisible: ReadonlyArray<Card> = []
  const visibleCards = computed(() => {
    let next: ReadonlyArray<Card>
    if (size.value.w === 0) {
      next = plainCards.value
    } else {
      const area = expand(visibleRect(viewport.value, size.value), 400 / viewport.value.k)
      const keep = new Set([...selection.value, ...(drag.value?.ids ?? []), ...(editingId.value ? [editingId.value] : [])])
      next = plainCards.value.filter(c => keep.has(c.id) || intersects(rectOf(c), area))
    }
    if (next.length === lastVisible.length && next.every((c, i) => c === lastVisible[i])) return lastVisible
    lastVisible = next
    return next
  })

  /** Lines to draw: on screen (with a margin) or selected. Same array when nothing changed. */
  let lastLines: ReadonlyArray<CardOf<'line'>> = []
  const visibleLines = computed(() => {
    const geoms = lineGeoms.value
    const area = size.value.w === 0 ? null : expand(visibleRect(viewport.value, size.value), 400 / viewport.value.k)
    const next = lines.value.filter(l => geoms.has(l.id) && (!area || selection.value.has(l.id) || intersects(geoms.get(l.id)!.bounds, area)))
    if (next.length === lastLines.length && next.every((c, i) => c === lastLines[i])) return lastLines
    lastLines = next
    return next
  })

  /**
   * Below this zoom cards may draw a simplified, non-interactive version (same size): their
   * controls are too small to use and mounting hundreds of them stalls zoom-to-fit.
   */
  const detailed = computed(() => viewport.value.k >= DETAIL_ZOOM)

  // ---- applying ops (with undo history) -----------------------------------

  const apply = (ops: ReadonlyArray<Op>, recordHistory = true) => {
    if (ops.length === 0) return
    if (recordHistory) history.push({ forward: ops, inverse: inverseOf(cardMap.value, ops) })
    model.apply(ops)
  }
  /** Records changes already applied (without history) as one undo step. */
  const record = (forward: ReadonlyArray<Op>, inverse: ReadonlyArray<Op>) => history.push({ forward, inverse })
  const undo = () => {
    const ops = history.undo()
    if (ops) model.apply(ops)
  }
  const redo = () => {
    const ops = history.redo()
    if (ops) model.apply(ops)
  }

  // ---- viewport -------------------------------------------------------------

  const attach = (el: HTMLElement, transform: (v: Viewport, animate: boolean) => void) => {
    root = el
    setTransform = transform
  }
  const detach = () => {
    root = null
  }
  const setViewport = (v: Viewport, animate = false) => setTransform(v, animate)
  const center = (): Point => ({ x: size.value.w / 2, y: size.value.h / 2 })
  const zoomBy = (factor: number, at: Point = center()) => setViewport(zoomAt(viewport.value, at, factor), true)
  const zoomTo = (k: number) => zoomBy(k / viewport.value.k)
  const fit = () => setViewport(fitBounds(boundsOf(topLevel.value.map(rectOf)), size.value), true)
  const toWorldPoint = (clientX: number, clientY: number): Point => {
    const r = root?.getBoundingClientRect()
    const v = viewport.value
    return { x: (clientX - (r?.left ?? 0) - v.x) / v.k, y: (clientY - (r?.top ?? 0) - v.y) / v.k }
  }
  /** Selects a card and centers the view on it (search results). */
  const focusCard = (id: CardId) => {
    const card = cardMap.value.get(id)
    if (!card) return
    // Column children have no canvas position of their own: center on their column.
    const anchor = (card.columnId && cardMap.value.get(card.columnId)) || card
    const r = rectOf(anchor)
    const k = Math.max(viewport.value.k, 0.8)
    select([card.id])
    setViewport({ k, x: size.value.w / 2 - (r.x + r.w / 2) * k, y: size.value.h / 2 - (r.y + r.h / 2) * k }, true)
  }
  /** World point at the middle of the screen (where rail clicks place cards). */
  const viewportCenter = (): Point => toWorldPoint((root?.getBoundingClientRect().left ?? 0) + size.value.w / 2, (root?.getBoundingClientRect().top ?? 0) + size.value.h / 2)

  // ---- selection ------------------------------------------------------------

  const select = (ids: Iterable<CardId>) => {
    selection.value = new Set(ids)
  }
  const clearSelection = () => select([])
  const selectAll = () => select(topLevel.value.map(c => c.id))
  const selectedCards = () => [...selection.value].map(id => cardMap.value.get(id)).filter((c): c is Card => !!c)

  // ---- commands ---------------------------------------------------------------

  const nudge = (dx: number, dy: number) =>
    apply(selectedCards().filter(c => c.columnId === null).flatMap((c): Array<Op> => {
      if (!isLine(c)) return [{ _tag: 'update', id: c.id, rev: c.rev, set: { x: c.x + dx, y: c.y + dy } }]
      const content = translateLine(c, dx, dy)
      return content ? [lineUpdate(c, content)] : []
    }))
  /** Trashes the selection; lines attached to trashed cards go along. */
  const deleteSelection = () => {
    deleteCards([...selection.value])
    clearSelection()
  }
  /** Trashes cards together with their lines (one batch, undoable unless `recordHistory` is false). */
  const deleteCards = (ids: ReadonlyArray<CardId>, recordHistory = true) => apply(deleteWithLines(model.cards.value, ids), recordHistory)
  const reorderZ = (direction: 1 | -1) => {
    const others = topLevel.value.filter(c => !selection.value.has(c.id)).map(c => c.z)
    const edge = others.length === 0 ? 0 : direction === 1 ? Math.max(...others) : Math.min(...others)
    const cards = selectedCards().filter(c => c.columnId === null).sort((a, b) => a.z - b.z)
    apply(cards.map((c, i) => ({ _tag: 'update' as const, id: c.id, rev: c.rev, set: { z: direction === 1 ? edge + 1 + i : edge - cards.length + i } })))
  }
  /** The center of a free `w`×`h` spot near `near` (spiral search), so new cards don't pile up. */
  const freeSpot = (w: number, h: number, near: Point): Point => {
    const rects = plainCards.value.map(rectOf)
    const fits = (p: Point) => !rects.some(r => intersects(expand({ x: p.x - w / 2, y: p.y - h / 2, w, h }, 16), r))
    if (fits(near)) return near
    for (let ring = 1; ring <= 40; ring++) {
      const d = ring * 48
      const candidates = [[1, 0], [0, 1], [1, 1], [-1, 0], [0, -1], [-1, 1], [1, -1], [-1, -1]]
      for (const [cx, cy] of candidates) {
        const p = { x: near.x + cx! * d, y: near.y + cy! * d }
        if (fits(p)) return p
      }
    }
    return near
  }
  /** The z for a new card: above everything. */
  const nextZ = () => Math.max(0, ...topLevel.value.map(c => c.z)) + 1
  const createCards = (cards: ReadonlyArray<NewCard>, selectThem = true) => {
    apply(cards.map(card => ({ _tag: 'create' as const, card })))
    if (selectThem) select(cards.map(c => c.id))
  }
  const startEditing = (id: CardId | null) => {
    editingId.value = id
  }

  // ---- drag and drop ------------------------------------------------------------

  const domRectOf = (id: CardId): Rect | null => {
    const el = root?.querySelector<HTMLElement>(`[data-card-id="${id}"]`)
    if (!el) return null
    const r = el.getBoundingClientRect()
    const tl = toWorldPoint(r.left, r.top)
    return { x: tl.x, y: tl.y, w: r.width / viewport.value.k, h: r.height / viewport.value.k }
  }

  const findTarget = (clientX: number, clientY: number, ids: ReadonlyArray<CardId>): DropTarget | null => {
    if (typeof document.elementsFromPoint !== 'function') return null
    for (const el of document.elementsFromPoint(clientX, clientY) as Array<HTMLElement>) {
      const host = el.closest<HTMLElement>('[data-drop-kind]')
      if (!host) continue
      const kind = host.dataset.dropKind
      const id = host.dataset.dropId as CardId | undefined
      if (id && ids.includes(id)) continue
      if (kind === 'trash') return { kind: 'trash' }
      if (!id) continue
      if (kind === 'board' || kind === 'breadcrumb') return { kind, id }
      if (kind === 'column') {
        const children = [...host.querySelectorAll<HTMLElement>('[data-column-child]')].filter(c => !ids.includes(c.dataset.cardId as CardId))
        const index = children.filter((c) => {
          const r = c.getBoundingClientRect()
          return r.top + r.height / 2 < clientY
        }).length
        return { kind: 'column', id, index }
      }
    }
    return null
  }

  const armSpringLoad = (target: DropTarget | null, ids: ReadonlyArray<CardId>) => {
    const key = target && (target.kind === 'board' || target.kind === 'breadcrumb') ? `${target.kind}:${target.id}` : ''
    if (key === springKey) return
    springKey = key
    if (springTimer) clearTimeout(springTimer)
    springTimer = null
    if (key && target && (target.kind === 'board' || target.kind === 'breadcrumb')) {
      springTimer = setTimeout(() => {
        springTimer = null
        springKey = ''
        options.onSpringLoad?.(target, ids, controller)
      }, SPRING_LOAD_MS)
    }
  }

  const beginDrag = (s: PointerSession) => {
    const ids = [...selection.value].filter(id => cardMap.value.has(id))
    const origin = new Map<CardId, Rect>()
    for (const id of ids) {
      const card = cardMap.value.get(id)!
      origin.set(id, card.columnId === null ? rectOf(card) : (domRectOf(id) ?? rectOf(card)))
    }
    drag.value = { ids, origin, dx: 0, dy: 0, guides: [], target: null, duplicate: false }
    s.moved = true
  }

  const updateDrag = (e: PointerEvent, s: PointerSession) => {
    const d = drag.value
    if (!d) return
    const world = toWorldPoint(e.clientX, e.clientY)
    let dx = world.x - s.startWorld.x
    let dy = world.y - s.startWorld.y
    let guides: ReadonlyArray<Guide> = []
    // lines don't snap: only the cards in the selection line up with others
    const moving = boundsOf([...d.origin.entries()].filter(([id]) => !isLine(cardMap.value.get(id)!)).map(([, r]) => ({ ...r, x: r.x + dx, y: r.y + dy })))
    if (moving && !e.metaKey) {
      const ids = new Set(d.ids)
      const others = visibleCards.value.filter(c => !ids.has(c.id)).map(rectOf)
      const snap = snapRect(moving, others, SNAP_PX / viewport.value.k)
      dx += snap.dx
      dy += snap.dy
      guides = snap.guides
    }
    const target = findTarget(e.clientX, e.clientY, d.ids)
    armSpringLoad(target, d.ids)
    drag.value = { ...d, dx, dy, guides, target, duplicate: e.altKey }
  }

  const dropOps = (d: DragState): Array<Op> => {
    const cards = d.ids.map(id => cardMap.value.get(id)).filter((c): c is Card => !!c)
    const at = (c: Card) => {
      const o = d.origin.get(c.id) ?? rectOf(c)
      return { x: Math.round(o.x + d.dx), y: Math.round(o.y + d.dy) }
    }
    const t = d.target
    if (t?.kind === 'trash') return deleteWithLines(model.cards.value, d.ids)
    if (t?.kind === 'board' || t?.kind === 'breadcrumb') return moveToBoardOps(t.id, d.ids, at, d)
    if (t?.kind === 'column') {
      const siblings = model.cards.value.filter(c => c.columnId === t.id && !d.ids.includes(c.id)).sort(byOrder)
      const after = siblings[t.index]?.order ?? null
      let before = siblings[t.index - 1]?.order ?? null
      return cards
        .filter(c => c.type !== 'column' && !isLine(c))
        .sort((a, b) => at(a).y - at(b).y)
        .map((c) => {
          const order = keyBetween(before, after)
          before = order
          return { _tag: 'move', id: c.id, rev: c.rev, to: { boardId: model.boardId, columnId: t.id, order } }
        })
    }
    if (d.duplicate) {
      const z = nextZ()
      const copies = new Map(cards.map(c => [c.id, makeCardId()]))
      // copied lines attach to the copies of their cards (or stay on the originals)
      const remap = (end: LineEnd): LineEnd => (end._tag === 'card' && copies.has(end.id) ? { _tag: 'card', id: copies.get(end.id)! } : end)
      return cards.map((c, i) => {
        const { rev: _r, createdAt: _c, updatedAt: _u, deletedAt: _d, ...rest } = c
        const content = isLine(c) ? ((moved => ({ ...moved, from: remap(moved.from), to: remap(moved.to) }))(translateLine(c, d.dx, d.dy) ?? c.content)) : c.content
        return { _tag: 'create', card: { ...rest, content, id: copies.get(c.id)!, boardId: model.boardId, columnId: null, order: '', ...at(c), z: z + i } as NewCard }
      })
    }
    return cards.flatMap((c): Array<Op> => {
      if (isLine(c)) {
        const content = translateLine(c, d.dx, d.dy)
        return content ? [lineUpdate(c, content)] : []
      }
      return [c.columnId === null
        ? { _tag: 'update', id: c.id, rev: c.rev, set: at(c) }
        : { _tag: 'move', id: c.id, rev: c.rev, to: { boardId: model.boardId, columnId: null, ...at(c) } }]
    })
  }

  /**
   * Moves cards to another board (drop on a tile or breadcrumb, spring-loading). Lines go along
   * when all their cards do; other lines keep that end where the card was.
   */
  const moveToBoardOps = (boardId: CardId, ids: ReadonlyArray<CardId>, at?: (card: Card) => Point, d?: { dx: number, dy: number }): Array<Op> => {
    // spring-loading builds these while the drag is still on: ends stay where the cards were
    const ops = moveWithLines(model.cards.value, ids, boardId, restRect, at)
    if (!d) return ops
    // free ends of lines that go along move with the drop
    return ops.flatMap((op) => {
      if (op._tag !== 'move') return [op]
      const card = cardMap.value.get(op.id)
      const content = card && isLine(card) ? translateLine(card, d.dx, d.dy) : null
      return content ? [op, { _tag: 'update', id: op.id, rev: op.rev, set: { content } } as Op] : [op]
    })
  }

  const endDrag = () => {
    const d = drag.value
    armSpringLoad(null, [])
    drag.value = null
    if (!d) return
    const ops = dropOps(d)
    if (d.duplicate && ops.every(op => op._tag === 'create')) {
      createCards(ops.map(op => (op as Extract<Op, { _tag: 'create' }>).card))
      return
    }
    apply(ops)
    if (d.target && d.target.kind !== 'column') clearSelection()
  }

  /** Cancels a drag without dropping (e.g. after spring-loading navigated away). */
  const cancelDrag = () => {
    armSpringLoad(null, [])
    drag.value = null
    session = null
  }

  // ---- pointer sessions -----------------------------------------------------------

  const onPointerMove = (e: PointerEvent) => {
    const s = session
    if (!s) return
    if (!s.moved && Math.hypot(e.clientX - s.start.x, e.clientY - s.start.y) < DRAG_THRESHOLD) return
    if (s.kind === 'card') {
      if (!s.moved) beginDrag(s)
      updateDrag(e, s)
    } else {
      s.moved = true
      const rect = rectFromPoints(s.startWorld, toWorldPoint(e.clientX, e.clientY))
      marquee.value = rect
      // a line is in the marquee when its middle is
      const hits = marqueeSelect(topLevel.value.map((c) => {
        const mid = isLine(c) ? lineGeoms.value.get(c.id)?.mid : undefined
        return { id: c.id, rect: mid ? { x: mid.x, y: mid.y, w: 0, h: 0 } : rectOf(c) }
      }), rect)
      selection.value = s.shift ? union(s.baseSelection, hits) : hits
    }
  }

  const onPointerUp = () => {
    const s = session
    session = null
    window.removeEventListener('pointermove', onPointerMove)
    window.removeEventListener('pointerup', onPointerUp)
    window.removeEventListener('pointercancel', onPointerUp)
    if (!s) return
    if (s.kind === 'card') {
      if (s.moved) endDrag()
      else if (!s.shift && s.cardId && selection.value.size > 1) select([s.cardId])
    } else {
      marquee.value = null
      if (!s.moved && !s.shift) clearSelection()
    }
  }

  const startSession = (e: PointerEvent, s: Omit<PointerSession, 'moved'>) => {
    session = { ...s, moved: false }
    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerup', onPointerUp)
    window.addEventListener('pointercancel', onPointerUp)
  }

  const onCardPointerDown = (e: PointerEvent, card: Card) => {
    if (e.button !== 0 || spaceDown.value || editingId.value === card.id || isEditableTarget(e.target)) return
    e.stopPropagation()
    if (editingId.value) editingId.value = null
    if (e.shiftKey) selection.value = toggle(selection.value, card.id)
    else if (!selection.value.has(card.id)) select([card.id])
    startSession(e, { kind: 'card', start: { x: e.clientX, y: e.clientY }, startWorld: toWorldPoint(e.clientX, e.clientY), cardId: card.id, shift: e.shiftKey, baseSelection: selection.value })
  }

  /** A line was pressed: select it, then drag it like a card (a line attached at both ends bends instead). */
  const onLinePointerDown = (e: PointerEvent, line: CardOf<'line'>) => {
    if (e.button !== 0 || spaceDown.value) return
    e.stopPropagation()
    if (editingId.value && editingId.value !== line.id) editingId.value = null
    if (e.shiftKey) selection.value = toggle(selection.value, line.id)
    else if (!selection.value.has(line.id)) select([line.id])
    if (!e.shiftKey && selection.value.size === 1 && line.content.from._tag === 'card' && line.content.to._tag === 'card') return startBend(e, line)
    startSession(e, { kind: 'card', start: { x: e.clientX, y: e.clientY }, startWorld: toWorldPoint(e.clientX, e.clientY), cardId: line.id, shift: e.shiftKey, baseSelection: selection.value })
  }

  /** Follows the pointer until release (handles: line ends, bend, connector). `onMove` runs once it moved past the threshold. */
  const track = (e: PointerEvent, onMove: (ev: PointerEvent) => void, onUp: (moved: boolean, ev: PointerEvent) => void) => {
    e.stopPropagation()
    e.preventDefault()
    let moved = false
    const move = (ev: PointerEvent) => {
      if (!moved && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < DRAG_THRESHOLD) return
      moved = true
      onMove(ev)
    }
    const stop = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
      sessionEnds.delete(stop)
    }
    const up = (ev: PointerEvent) => {
      stop()
      onUp(moved, ev)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
    sessionEnds.add(stop)
  }

  /** The card a line end at this screen point attaches to: a card on the canvas (a card in a column: the column). */
  const cardAt = (clientX: number, clientY: number, exclude: CardId | null): CardId | null => {
    if (typeof document.elementsFromPoint !== 'function') return null
    for (const el of document.elementsFromPoint(clientX, clientY) as Array<HTMLElement>) {
      const host = el.closest?.<HTMLElement>('[data-card-id]')
      if (!host || !root?.contains(host)) continue
      let card = cardMap.value.get(host.dataset.cardId as CardId)
      if (card && card.columnId !== null) card = cardMap.value.get(card.columnId)
      if (!card || isLine(card) || card.id === exclude) continue
      return card.id
    }
    return null
  }
  const latestLine = (line: CardOf<'line'>) => (cardMap.value.get(line.id) as CardOf<'line'> | undefined) ?? line

  /** Drags the middle of a line to curve it (snaps straight near the middle). */
  const startBend = (e: PointerEvent, line: CardOf<'line'>) => track(e, (ev) => {
    const current = latestLine(line)
    lineEdit.value = { id: line.id, content: { ...current.content, bend: bendFor(current, anchorRect, toWorldPoint(ev.clientX, ev.clientY)) } }
  }, (moved) => {
    const edit = lineEdit.value
    lineEdit.value = null
    if (moved && edit && edit.content.bend !== latestLine(line).content.bend) apply([lineUpdate(line, edit.content)])
  })

  /** Drags one end of a line: over a card it attaches to it, elsewhere it's a free point. */
  const startEndDrag = (e: PointerEvent, line: CardOf<'line'>, which: 'from' | 'to') => track(e, (ev) => {
    const current = latestLine(line)
    const other = which === 'from' ? current.content.to : current.content.from
    const target = cardAt(ev.clientX, ev.clientY, other._tag === 'card' ? other.id : null)
    connectTarget.value = target
    const p = toWorldPoint(ev.clientX, ev.clientY)
    const end: LineEnd = target ? { _tag: 'card', id: target } : { _tag: 'point', x: Math.round(p.x), y: Math.round(p.y) }
    lineEdit.value = { id: line.id, content: { ...current.content, [which]: end } }
  }, (moved) => {
    const edit = lineEdit.value
    lineEdit.value = null
    connectTarget.value = null
    if (moved && edit) apply([lineUpdate(line, edit.content)])
  })

  /** Draws a new line from `card`'s connector handle to another card (or a free point). */
  const startConnect = (e: PointerEvent, card: Card) => track(e, (ev) => {
    const target = cardAt(ev.clientX, ev.clientY, card.id)
    connectTarget.value = target
    const p = toWorldPoint(ev.clientX, ev.clientY)
    const to: LineEnd = target ? { _tag: 'card', id: target } : { _tag: 'point', x: Math.round(p.x), y: Math.round(p.y) }
    const line = newLine(model.boardId, { _tag: 'card', id: card.id }, to, draftLine.value ? { id: draftLine.value.id } : {})
    draftLine.value = { ...line, rev: 0, createdAt: 0, updatedAt: 0, deletedAt: null }
  }, (_moved, ev) => {
    const draft = draftLine.value
    draftLine.value = null
    connectTarget.value = null
    if (!draft) return
    // let go over the card it started from: no line
    const source = anchorRect(card.id)
    const p = toWorldPoint(ev.clientX, ev.clientY)
    if (draft.content.to._tag === 'point' && source && p.x >= source.x && p.x <= source.x + source.w && p.y >= source.y && p.y <= source.y + source.h) return
    const g = lineGeometry(draft, anchorRect)
    createCards([newLine(model.boardId, draft.content.from, draft.content.to, { id: draft.id, z: nextZ(), ...(g ? { bounds: boxOf(g.bounds) } : {}) })])
  })

  /** Changes a line's arrows, style or label (one undoable op). */
  const updateLine = (line: CardOf<'line'>, patch: Partial<CardOf<'line'>['content']>) => {
    const current = latestLine(line)
    apply([lineUpdate(current, { ...current.content, ...patch })])
  }

  const onBackgroundPointerDown = (e: PointerEvent) => {
    if (e.button !== 0 || spaceDown.value) return
    if ((e.target as HTMLElement).closest?.('[data-card], [data-canvas-ui]')) return
    editingId.value = null
    startSession(e, { kind: 'marquee', start: { x: e.clientX, y: e.clientY }, startWorld: toWorldPoint(e.clientX, e.clientY), shift: e.shiftKey, baseSelection: selection.value })
  }

  const onBackgroundDblClick = (e: MouseEvent) => {
    if ((e.target as HTMLElement).closest?.('[data-card], [data-canvas-ui]')) return
    options.onCreateAt?.(toWorldPoint(e.clientX, e.clientY), controller)
  }

  const onCardDblClick = (card: Card) => options.onOpen?.(card, controller)

  // ---- keyboard (off while an editor or input has focus) ---------------------

  const onKeyDown = (e: KeyboardEvent) => {
    const mod = e.metaKey || e.ctrlKey
    if (isEditableTarget(e.target)) {
      if (e.key === 'Escape') {
        // Rich editors unmount on leave (which drops focus); plain inputs just lose focus.
        if (!(e.target as HTMLElement).closest?.('[data-editor]')) (e.target as HTMLElement).blur?.()
        editingId.value = null
      }
      return
    }
    if (options.onKey?.(e, controller)) return
    const step = e.shiftKey ? 10 : 1
    const key = e.key
    if (key === ' ') {
      spaceDown.value = true
      e.preventDefault()
    } else if (mod && (key === '=' || key === '+')) {
      e.preventDefault()
      zoomBy(1.25)
    } else if (mod && key === '-') {
      e.preventDefault()
      zoomBy(0.8)
    } else if (mod && key === '0') {
      e.preventDefault()
      zoomTo(1)
    } else if (mod && e.shiftKey && (key === 'ArrowUp' || key === 'ArrowDown')) {
      e.preventDefault()
      reorderZ(key === 'ArrowUp' ? 1 : -1)
    } else if (mod && key.toLowerCase() === 'z') {
      e.preventDefault()
      if (e.shiftKey) redo()
      else undo()
    } else if (mod && key.toLowerCase() === 'y') {
      e.preventDefault()
      redo()
    } else if (mod && key.toLowerCase() === 'a') {
      e.preventDefault()
      selectAll()
    } else if (!mod && !e.altKey && key.toLowerCase() === 'z') {
      fit()
    } else if (key.startsWith('Arrow') && !mod && selection.value.size > 0) {
      e.preventDefault()
      const d = { ArrowUp: [0, -step], ArrowDown: [0, step], ArrowLeft: [-step, 0], ArrowRight: [step, 0] }[key]
      if (d) nudge(d[0]!, d[1]!)
    } else if ((key === 'Delete' || key === 'Backspace') && selection.value.size > 0) {
      e.preventDefault()
      deleteSelection()
    } else if (key === 'Escape') {
      clearSelection()
    } else if (key === 'Enter' && selection.value.size === 1) {
      const card = selectedCards()[0]
      if (card) {
        e.preventDefault()
        options.onOpen?.(card, controller)
      }
    }
  }

  const onExternalDragOver = (e: DragEvent) => {
    if (!options.onExternalDrop) return
    e.preventDefault()
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
  }
  const onExternalDrop = (e: DragEvent) => {
    // a note being edited took the drop
    if (!options.onExternalDrop || e.defaultPrevented) return
    e.preventDefault()
    options.onExternalDrop(e, toWorldPoint(e.clientX, e.clientY), controller)
  }
  const onPointerTrack = (e: PointerEvent) => {
    lastPointer = { x: e.clientX, y: e.clientY }
  }
  /** Where pasted content goes: under the pointer if it is over the canvas, else the screen center. */
  const pastePoint = (): Point => {
    const r = root?.getBoundingClientRect()
    if (lastPointer && r && lastPointer.x >= r.left && lastPointer.x <= r.right && lastPointer.y >= r.top && lastPointer.y <= r.bottom) {
      return toWorldPoint(lastPointer.x, lastPointer.y)
    }
    return viewportCenter()
  }
  const onPaste = (e: ClipboardEvent) => {
    if (!options.onPaste || isEditableTarget(e.target) || isEditableTarget(document.activeElement)) return
    options.onPaste(e, pastePoint(), controller)
  }

  /** Starts a width resize from a handle; commits one update op on release. */
  const startResize = (e: PointerEvent, card: Card, minWidth = 120) => {
    e.stopPropagation()
    e.preventDefault()
    const startX = e.clientX
    const startW = card.w
    const move = (ev: PointerEvent) => {
      resizing.set(card.id, Math.max(minWidth, Math.round(startW + (ev.clientX - startX) / viewport.value.k)))
    }
    const stop = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', cancel)
      sessionEnds.delete(stop)
      resizing.delete(card.id)
    }
    const up = () => {
      const w = resizing.get(card.id)
      stop()
      if (w !== undefined && w !== card.w) apply([{ _tag: 'update', id: card.id, rev: card.rev, set: { w } }])
    }
    // An interrupted gesture (touch or pen taken over by the browser) keeps the old width.
    const cancel = stop
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', cancel)
    sessionEnds.add(stop)
  }

  /**
   * Ends what is still running when the canvas goes away: window listeners of a session in
   * progress, the spring-load timer, then `options.onDispose` (e.g. to save the viewport). Safe to call twice.
   */
  const dispose = () => {
    if (disposed) return
    disposed = true
    for (const stop of [...sessionEnds]) stop()
    if (session) {
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', onPointerUp)
      window.removeEventListener('pointercancel', onPointerUp)
    }
    cancelDrag()
    marquee.value = null
    options.onDispose?.()
  }

  const onKeyUp = (e: KeyboardEvent) => {
    if (e.key === ' ') spaceDown.value = false
  }

  const controller = {
    model,
    viewport,
    size,
    selection,
    drag,
    marquee,
    editingId,
    spaceDown,
    measured,
    resizing,
    visibleCards,
    visibleLines,
    lineGeoms,
    draftGeom,
    connectTarget,
    lineEdit,
    detailed,
    topLevel,
    cardMap,
    history,
    rectOf,
    attach,
    detach,
    setViewport,
    zoomBy,
    zoomTo,
    fit,
    toWorldPoint,
    viewportCenter,
    focusCard,
    select,
    clearSelection,
    selectAll,
    apply,
    undo,
    redo,
    record,
    nudge,
    deleteSelection,
    deleteCards,
    reorderZ,
    nextZ,
    freeSpot,
    createCards,
    startEditing,
    cancelDrag,
    onCardPointerDown,
    onLinePointerDown,
    startBend,
    startEndDrag,
    startConnect,
    updateLine,
    moveToBoardOps,
    onBackgroundPointerDown,
    onBackgroundDblClick,
    onCardDblClick,
    onKeyDown,
    onKeyUp,
    onExternalDragOver,
    onExternalDrop,
    onPointerTrack,
    onPaste,
    pastePoint,
    startResize,
    dispose,
    /** Offset (world units) of a card being dragged, or null. */
    dragOffset: dragOffsetOf,
    isDragging: (id: CardId) => !!drag.value?.ids.includes(id)
  }
  return controller
}

export type CanvasController = ReturnType<typeof createCanvasController>
