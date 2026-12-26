import { Clock, Effect, Schema } from 'effect'
import { Conflict, Forbidden } from '#layers/core/shared/errors'
import { type Card, type CardOf, contentSchemas, type LineEnd, type NewCard } from '../../shared/card'
import type { CardId } from '../../shared/ids'
import type { CardPatch, Destination, Op, OpsResult } from '../../shared/ops'
import { CARD_COLOR_MAX, NOTE_DOC_JSON_MAX } from '../../shared/limits'
import { byOrder, isOrderKey, keyBetween } from '../../shared/order'
import { type CardConflict, CardNotFound, CyclicMove, IdConflict, InvalidOp, RevisionConflict } from '../domain/errors'
import { AppliedBatches, BoardActor, BoardsLimits, CardStore, ContentCodec, RefTargets } from '../domain/ports'
import { boardHeight, isTrashed, nearestLiveBoard, requireBoard, requireCard, subtree } from './tree'

const NoteInput = Schema.Struct({ doc: Schema.Unknown })

/** What a batch did: the revs it set, and every board it touched (for the live-update message). */
export type AppliedOps = OpsResult & { readonly boardIds: ReadonlyArray<string> }

/** Validates `raw` against the card type's content schema; notes get fresh projections. */
const decodeContent = Effect.fn('boards.decodeContent')(function* (type: Card['type'], raw: unknown) {
  const limits = yield* BoardsLimits
  if (type === 'note') {
    const codec = yield* ContentCodec
    const input = yield* Schema.decodeUnknownEffect(NoteInput)(raw).pipe(
      Effect.mapError(e => new InvalidOp({ reason: `Invalid note content: ${e.message}` }))
    )
    // The plain text can be short while attributes and marks carry megabytes.
    const size = yield* Effect.try({
      try: () => JSON.stringify(input.doc)?.length ?? 0,
      catch: () => new InvalidOp({ reason: 'Invalid note content: the document is not JSON' })
    })
    if (size > NOTE_DOC_JSON_MAX) {
      return yield* new InvalidOp({ reason: `A note document holds at most ${NOTE_DOC_JSON_MAX} characters` })
    }
    const projections = yield* Effect.try({
      try: () => ({ markdown: codec.toMarkdown(input.doc), text: codec.toText(input.doc) }),
      catch: () => new InvalidOp({ reason: 'Invalid note content: the document is not a note' })
    })
    if (projections.text.length > limits.maxNoteText) {
      return yield* new InvalidOp({ reason: `A note holds at most ${limits.maxNoteText} characters` })
    }
    return { doc: input.doc, ...projections }
  }
  const content = yield* Schema.decodeUnknownEffect(contentSchemas[type] as Schema.Codec<unknown>)(raw).pipe(
    Effect.mapError(e => new InvalidOp({ reason: `Invalid ${type} content: ${e.message}` }))
  )
  if (type === 'todo' && (content as { items: ReadonlyArray<unknown> }).items.length > limits.maxTodoItems) {
    return yield* new InvalidOp({ reason: `A to-do list holds at most ${limits.maxTodoItems} items` })
  }
  return content
})

/**
 * A ref must point at something in the workspace the actor may see (phase 2 D2, D16); a target
 * that went away later does not matter until the ref is pointed somewhere else.
 */
const requireRefTarget = Effect.fn('boards.requireRefTarget')(function* (content: CardOf<'ref'>['content']) {
  const actor = yield* BoardActor
  if (!(yield* (yield* RefTargets).exists(actor.workspaceId, actor.id, content.kind, content.targetId))) {
    return yield* new InvalidOp({ reason: `No ${content.kind} ${JSON.stringify(content.targetId).slice(0, 80)} in this workspace` })
  }
})

/** A card's color is at most CARD_COLOR_MAX characters. */
const requireColor = (color: string | null | undefined) =>
  color != null && color.length > CARD_COLOR_MAX
    ? Effect.fail(new InvalidOp({ reason: `A color is at most ${CARD_COLOR_MAX} characters` }))
    : Effect.void

/** A client-supplied order key must be a valid key (the stored ones are what later appends read). */
const requireOrderKey = (order: string) =>
  isOrderKey(order) ? Effect.void : Effect.fail(new InvalidOp({ reason: `Invalid order key: ${JSON.stringify(order).slice(0, 80)}` }))

/** A live column on `boardId` that can take `card` as a child. */
const requireColumn = Effect.fn('boards.requireColumn')(function* (columnId: CardId, boardId: CardId, cardType: Card['type']) {
  if (cardType === 'column') {
    return yield* new InvalidOp({ reason: 'A column cannot be placed inside a column' })
  }
  if (cardType === 'line') {
    return yield* new InvalidOp({ reason: 'A line cannot be placed inside a column' })
  }
  const column = yield* requireCard(columnId)
  if (column.type !== 'column') {
    return yield* new InvalidOp({ reason: `${columnId} is not a column` })
  }
  if (column.boardId !== boardId) {
    return yield* new InvalidOp({ reason: `Column ${columnId} is not on board ${boardId}` })
  }
  return column
})

/** The order key that appends to the end of a column, ignoring `exclude`. */
const appendKey = Effect.fn('boards.appendKey')(function* (columnId: CardId, exclude: CardId) {
  const store = yield* CardStore
  const siblings = (yield* store.listByColumn(columnId)).filter(c => c.id !== exclude && c.deletedAt === null).sort(byOrder)
  return keyBetween(siblings[siblings.length - 1]?.order ?? null, null)
})

/**
 * A top-level board is the creator's to delete or move into another board, or an owner's or
 * admin's. Moving it counts as deleting, so the rule cannot be walked around.
 */
const requireMayChangeTopLevel = Effect.fn('boards.requireMayChangeTopLevel')(function* (card: Card, action: 'delete' | 'move') {
  const actor = yield* BoardActor
  if (actor.canDeleteBoards || (yield* (yield* CardStore).createdBy(card.id)) === actor.id) {
    return
  }
  return yield* new Forbidden({
    message: action === 'delete'
      ? 'Only its creator, owners and admins can delete this board'
      : 'Only its creator, owners and admins can move this board into another board'
  })
})

/**
 * Applies a client batch at most once, for the actor's store: a repeated `batchId` (a retry
 * whose response was lost) gets the first result and writes nothing. The record is saved with
 * the batch.
 */
export const applyOpsOnce = Effect.fn('boards.applyOpsOnce')(function* (batchId: string, ops: ReadonlyArray<Op>) {
  const store = yield* CardStore
  const batches = yield* AppliedBatches
  const opsHash = fingerprint(JSON.stringify(ops))
  return yield* store.transaction(Effect.gen(function* () {
    const done = yield* batches.get(batchId)
    // A retry resends the same ops; different ops under a used id would be silently skipped.
    if (done && done.opsHash !== opsHash) {
      return yield* new InvalidOp({ reason: 'Batch id already used for different changes' })
    }
    if (done) {
      // Nothing changed this time, so there is nothing to announce.
      const replay: AppliedOps = { ...done.result, boardIds: [] }
      return replay
    }
    const applied = yield* applyOps(ops)
    yield* batches.remember(batchId, opsHash, { results: applied.results }, yield* Clock.currentTimeMillis)
    return applied
  }))
})

/** 64-bit FNV-1a as hex (two 32-bit lanes); enough to tell a retry from a reused id. */
const fingerprint = (text: string) => {
  let a = 0x811C9DC5
  let b = 0x01000193 ^ 0x5BD1E995
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    a = Math.imul(a ^ c, 0x01000193)
    b = Math.imul(b ^ c, 0x5BD1E995)
  }
  return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0')
}

/**
 * Applies a batch atomically. All revs are checked against the stored cards before
 * anything is written; any stale rev rejects the batch with every conflict listed. A batch
 * over a limit is rejected whole.
 */
export const applyOps = Effect.fn('boards.applyOps')(function* (ops: ReadonlyArray<Op>) {
  const store = yield* CardStore
  const limits = yield* BoardsLimits
  if (ops.length > limits.maxOpsPerBatch) {
    return yield* new InvalidOp({ reason: `A batch holds at most ${limits.maxOpsPerBatch} changes` })
  }
  return yield* store.transaction(Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis
    const createdIds = new Set(ops.flatMap(op => (op._tag === 'create' ? [op.card.id] : [])))

    // 1. Rev pre-check (ops on cards created in this batch are exempt).
    // Every op on an existing card must carry the card's rev at batch start.
    const conflicts: Array<CardConflict> = []
    const conflicted = new Set<CardId>()
    const revs = new Map<CardId, number>()
    for (const op of ops) {
      if (op._tag === 'create' || createdIds.has(op.id) || conflicted.has(op.id)) {
        continue
      }
      if (!revs.has(op.id)) {
        const card = op._tag === 'restore' ? yield* store.get(op.id) : yield* requireCard(op.id)
        if (!card) {
          return yield* new CardNotFound({ id: op.id })
        }
        revs.set(op.id, card.rev)
      }
      const actualRev = revs.get(op.id)!
      if (actualRev !== op.rev) {
        conflicted.add(op.id)
        conflicts.push({ id: op.id, expectedRev: op.rev, actualRev })
      }
    }
    if (conflicts.length > 0) {
      return yield* new RevisionConflict({ conflicts })
    }

    // 2. Apply in order. Each touched card's rev goes up by exactly one per batch.
    const baseRev = new Map<CardId, number>()
    /** Every board a card of this batch sat on before or after, and every board it is itself. */
    const touchedBoards = new Set<string>()
    const noteBoards = (card: Card | undefined) => {
      if (card?.boardId) {
        touchedBoards.add(card.boardId)
      }
      if (card?.type === 'board') {
        touchedBoards.add(card.id)
      }
    }
    const write = (card: Card, before: Card | undefined) =>
      Effect.suspend(() => {
        if (!baseRev.has(card.id)) {
          baseRev.set(card.id, before?.rev ?? 0)
        }
        noteBoards(before)
        noteBoards(card)
        return store.put({ ...card, rev: baseRev.get(card.id)! + 1, updatedAt: now } as Card)
      })
    /** The boards inside a card that is trashed or restored (they change with it). */
    const noteInnerBoards = Effect.fn('boards.applyOps.noteInnerBoards')(function* (card: Card) {
      for (const inner of yield* subtree(card)) {
        noteBoards(inner)
      }
    })

    // Cards that left their board in this batch (where they were drawn) and cards trashed in it:
    // their lines are reconciled at the end, so API and MCP batches keep lines whole (step 3).
    const left = new Map<CardId, { readonly boardId: CardId, readonly rect: Rect }>()
    /** Trashed in this batch: card (or column child) -> its board and the card that was trashed. */
    const trashed = new Map<CardId, { readonly boardId: CardId, readonly root: CardId }>()
    /** Cards the batch restored, as they were in the trash, with the cards in them (columns). */
    const restoredBatch: Array<{ readonly card: Card, readonly inside: ReadonlyArray<CardId> }> = []
    const touched = new Set<CardId>()
    /** Lines the batch made or gave new content, with the content they had before it (undefined: new). */
    const linesChanged = new Map<CardId, CardOf<'line'>['content'] | undefined>()
    let adds = 0
    /** Where a card is drawn: a card in a column is drawn as its column. */
    const placedRect = Effect.fn('boards.applyOps.placedRect')(function* (card: Card) {
      const column = card.columnId === null ? undefined : yield* store.get(card.columnId)
      const { x, y, w, h } = column ?? card
      return { x, y, w, h }
    })

    const create = Effect.fn('boards.applyOps.create')(function* (input: NewCard) {
      if ((yield* store.get(input.id)) !== undefined) {
        return yield* new IdConflict({ id: input.id })
      }
      // Top-level boards are made by the create-board endpoint only.
      if (!input.boardId) {
        return yield* new InvalidOp({ reason: 'A card needs a board' })
      }
      yield* requireColor(input.color)
      const { path } = yield* requireBoard(input.boardId)
      if (input.type === 'board' && path.length + 1 > limits.maxBoardDepth) {
        return yield* new InvalidOp({ reason: `Boards nest at most ${limits.maxBoardDepth} levels deep` })
      }
      let order = ''
      if (input.columnId !== null) {
        yield* requireColumn(input.columnId, input.boardId, input.type)
        if (input.order) {
          yield* requireOrderKey(input.order)
        }
        order = input.order || (yield* appendKey(input.columnId, input.id))
      }
      const content = yield* decodeContent(input.type, input.content)
      if (input.type === 'ref') {
        yield* requireRefTarget(content as CardOf<'ref'>['content'])
      }
      if (input.type === 'line') {
        linesChanged.set(input.id, undefined)
      }
      adds++
      yield* write({ ...input, order, content, rev: 0, createdAt: now, updatedAt: now, deletedAt: null } as Card, undefined)
    })

    const update = Effect.fn('boards.applyOps.update')(function* (id: CardId, set: CardPatch) {
      const card = yield* requireCard(id)
      const { content, ...geometry } = set
      yield* requireColor(set.color)
      const next = { ...card, ...geometry } as Card
      if (content !== undefined) {
        const decoded = yield* decodeContent(card.type, content)
        if (card.type === 'ref') {
          const ref = decoded as CardOf<'ref'>['content']
          if (ref.kind !== card.content.kind || ref.targetId !== card.content.targetId) {
            yield* requireRefTarget(ref)
          }
        }
        if (card.type === 'line' && !linesChanged.has(card.id)) {
          linesChanged.set(card.id, card.content)
        }
        (next as { content: unknown }).content = decoded
      }
      yield* write(next, card)
    })

    const move = Effect.fn('boards.applyOps.move')(function* (id: CardId, to: Destination) {
      const card = yield* requireCard(id)
      if (!to.boardId) {
        return yield* new InvalidOp({ reason: 'A card can only move onto a board' })
      }
      const { path } = yield* requireBoard(to.boardId)
      // A top-level board going into another board is as good as deleting it from the list.
      if (card.boardId === null) {
        yield* requireMayChangeTopLevel(card, 'move')
      }
      // A board can't go into itself or a descendant; a column carries its child boards along.
      const movingBoards = card.type === 'board'
        ? [card.id]
        : card.type === 'column'
          ? (yield* store.listByColumn(card.id)).filter(c => c.type === 'board' && c.deletedAt === null).map(c => c.id)
          : []
      const blocked = movingBoards.find(b => path.some(p => p.id === b))
      if (blocked) {
        return yield* new CyclicMove({ id: blocked, target: to.boardId })
      }
      if (card.type === 'board' || card.type === 'column') {
        const height = yield* boardHeight(card)
        if (height > 0 && path.length + height > limits.maxBoardDepth) {
          return yield* new InvalidOp({ reason: `Boards nest at most ${limits.maxBoardDepth} levels deep` })
        }
      }

      let order = ''
      if (to.columnId !== null) {
        yield* requireColumn(to.columnId, to.boardId, card.type)
        if (to.order !== undefined) {
          yield* requireOrderKey(to.order)
        }
        order = to.order ?? (yield* appendKey(to.columnId, card.id))
      }
      if (card.boardId !== null && card.boardId !== to.boardId && card.type !== 'line') {
        const rect = yield* placedRect(card)
        const inside = card.type === 'column' ? yield* store.listByColumn(card.id) : []
        for (const c of [card, ...inside]) {
          if (!left.has(c.id)) {
            left.set(c.id, { boardId: card.boardId, rect })
          }
        }
      }
      yield* write({ ...card, boardId: to.boardId, columnId: to.columnId, order, x: to.x ?? card.x, y: to.y ?? card.y } as Card, card)
      if (card.type === 'column' && card.boardId !== to.boardId) {
        for (const child of yield* store.listByColumn(card.id)) {
          yield* write({ ...child, boardId: to.boardId } as Card, child)
        }
      }
      // Under a root of another project, the card and everything below it, the trash
      // included, take that project: the store's `put` does it for any card that changes board.
    })

    const trash = Effect.fn('boards.applyOps.delete')(function* (id: CardId) {
      const card = yield* requireCard(id)
      if (card.boardId === null) {
        yield* requireMayChangeTopLevel(card, 'delete')
      }
      if (card.boardId !== null && card.type !== 'line') {
        const inside = card.type === 'column' ? yield* store.listByColumn(card.id) : []
        // a child trashed on its own earlier in the batch keeps that (it stays trashed with its column back)
        for (const c of [card, ...inside]) {
          if (!trashed.has(c.id)) {
            trashed.set(c.id, { boardId: card.boardId, root: card.id })
          }
        }
      }
      yield* noteInnerBoards(card)
      yield* write({ ...card, deletedAt: now } as Card, card)
    })

    const restoreOne = Effect.fn('boards.applyOps.restore')(function* (id: CardId) {
      const card = yield* store.get(id)
      if (!card || card.deletedAt === null) {
        return yield* new CardNotFound({ id })
      }
      let restored = { ...card, deletedAt: null } as Card
      let relocated = false
      if (card.boardId !== null) {
        const board = yield* store.get(card.boardId)
        const boardOk = board !== undefined && board.type === 'board' && !(yield* isTrashed(board))
        if (!boardOk) {
          // Its board is trashed or gone: the nearest live board above it takes it, with its project.
          const live = yield* nearestLiveBoard(card.boardId)
          if (!live) {
            return yield* new Conflict({ message: 'Restore its board first' })
          }
          restored = { ...restored, boardId: live.id, columnId: null, order: '' } as Card
          relocated = true
        } else if (card.columnId !== null) {
          const column = yield* store.get(card.columnId)
          if (!column || column.boardId !== card.boardId || (yield* isTrashed(column))) {
            restored = { ...restored, columnId: null, order: '', x: column?.x ?? card.x, y: column?.y ?? card.y } as Card
          }
        }
      }
      yield* write(restored, card)
      if (relocated && card.type === 'column') {
        // The column's children go where it goes (as `move` does); the store gives them its project.
        for (const child of yield* store.listByColumn(card.id)) {
          yield* write({ ...child, boardId: restored.boardId } as Card, child)
        }
      }
      yield* noteInnerBoards(card)
      adds++
      if (!relocated && card.type !== 'line' && card.boardId !== null) {
        const inside = card.type === 'column' ? (yield* store.listByColumn(card.id)).filter(c => c.deletedAt === null).map(c => c.id) : []
        restoredBatch.push({ card, inside })
      }
    })

    for (const op of ops) {
      touched.add(op._tag === 'create' ? op.card.id : op.id)
      switch (op._tag) {
        case 'restore':
          yield* restoreOne(op.id)
          break
        case 'create':
          yield* create(op.card)
          break
        case 'update':
          yield* update(op.id, op.set)
          break
        case 'move':
          yield* move(op.id, op.to)
          break
        case 'delete':
          yield* trash(op.id)
          break
      }
    }

    // A line ends on a card of this workspace that isn't a line, made in this batch or before;
    // judged on the line as the batch leaves it, and only for ends it didn't have before.
    for (const [id, previous] of linesChanged) {
      const line = yield* store.get(id)
      if (line?.type !== 'line') {
        continue
      }
      const had = new Set([previous?.from, previous?.to].flatMap(end => (end?._tag === 'card' ? [end.id] : [])))
      for (const end of [line.content.from, line.content.to]) {
        if (end._tag !== 'card' || had.has(end.id)) {
          continue
        }
        const target = yield* store.get(end.id)
        if (!target || target.type === 'line') {
          return yield* new InvalidOp({ reason: `A line can't end on ${JSON.stringify(end.id).slice(0, 80)}: no such card in this workspace` })
        }
      }
    }

    // 3. Lines follow their cards, as the canvas does it: a line goes along when all its cards
    // move to the same board, otherwise a moved card's end stays as a free end where it was;
    // trashing a card trashes its lines (restore brings them back). Lines this batch changed
    // itself are left as sent.
    const boards = new Set([...[...left.values()].map(l => l.boardId), ...[...trashed.values()].map(t => t.boardId)])
    for (const boardId of boards) {
      for (const line of yield* store.listByBoard(boardId)) {
        if (line.type !== 'line' || line.deletedAt !== null || touched.has(line.id)) {
          continue
        }
        const ends = [line.content.from, line.content.to]
        const attached = ends.flatMap(end => (end._tag === 'card' ? [end.id] : []))
        // judged by where the cards are now: a card moved away and back, or trashed and restored, is still here
        const present = new Map<CardId, Card | undefined>()
        for (const id of attached) {
          present.set(id, yield* store.get(id))
        }
        let toTrash = false
        for (const id of attached) {
          const t = trashed.get(id)
          if (t?.boardId === boardId && (yield* store.get(t.root))?.deletedAt !== null) {
            toTrash = true
          }
        }
        if (toTrash) {
          yield* write({ ...line, deletedAt: now }, line)
          continue
        }
        const gone = new Set(attached.filter(id => left.get(id)?.boardId === boardId && present.get(id)?.boardId !== boardId))
        if (gone.size === 0) {
          continue
        }
        const destinations = new Set<CardId | null>()
        for (const id of gone) {
          destinations.add(present.get(id)?.boardId ?? null)
        }
        const target = [...destinations][0]
        if (gone.size === attached.length && destinations.size === 1 && target) {
          const box = yield* boundsOf(ends)
          yield* write({ ...line, boardId: target, ...box }, line)
          continue
        }
        const leave = (end: LineEnd): LineEnd => {
          const from = end._tag === 'card' && gone.has(end.id) ? left.get(end.id) : undefined
          return from ? { _tag: 'point', x: from.rect.x + from.rect.w / 2, y: from.rect.y + from.rect.h / 2 } : end
        }
        const content = { ...line.content, from: leave(line.content.from), to: leave(line.content.to) }
        const box = yield* boundsOf([content.from, content.to])
        yield* write({ ...line, content, ...box }, line)
      }
    }

    // A restored card brings back the lines trashed with it (same moment, same board) once
    // their other end is live; lines the batch restores itself are left.
    if (restoredBatch.length > 0) {
      // trashed lines by the cards they're attached to (one pass over the trash per batch)
      const byEnd = new Map<CardId, Array<CardOf<'line'>>>()
      for (const c of yield* store.listTrashed()) {
        if (c.type !== 'line' || touched.has(c.id)) {
          continue
        }
        for (const end of [c.content.from, c.content.to]) {
          if (end._tag === 'card') {
            byEnd.set(end.id, [...(byEnd.get(end.id) ?? []), c])
          }
        }
      }
      for (const { card, inside } of restoredBatch) {
        // only if the card is still back on that board after the whole batch
        const after = yield* store.get(card.id)
        if (!after || after.deletedAt !== null || after.boardId !== card.boardId) {
          continue
        }
        const back = new Set([card.id, ...inside])
        const candidates = new Set([...back].flatMap(id => byEnd.get(id) ?? []))
        for (const line of candidates) {
          if (line.deletedAt !== card.deletedAt || line.boardId !== card.boardId) {
            continue
          }
          const current = yield* store.get(line.id)
          if (!current || current.deletedAt === null) {
            continue
          }
          const ends = [line.content.from, line.content.to].flatMap(end => (end._tag === 'card' ? [end.id] : []))
          let live = true
          for (const id of ends.filter(id => !back.has(id))) {
            const other = yield* store.get(id)
            if (!other || other.deletedAt !== null || other.boardId !== card.boardId || (yield* isTrashed(other))) {
              live = false
            }
          }
          if (live) {
            yield* write({ ...current, deletedAt: null } as Card, current)
          }
        }
      }
    }

    // 4. A batch that adds cards may not take the workspace over its cap.
    if (adds > 0 && (yield* store.countLive()) > limits.maxCardsPerWorkspace) {
      return yield* new InvalidOp({ reason: `A workspace can have up to ${limits.maxCardsPerWorkspace} cards. Delete some you no longer need first.` })
    }

    const results = [...baseRev.entries()].map(([id, rev]) => ({ id, rev: rev + 1 }))
    return { results, boardIds: [...touchedBoards] } satisfies AppliedOps
  }))
})

interface Rect { readonly x: number, readonly y: number, readonly w: number, readonly h: number }

/** The box around a line's ends: points, and where attached cards are drawn (columns for cards in them). */
const boundsOf = Effect.fn('boards.boundsOf')(function* (ends: ReadonlyArray<LineEnd>) {
  const store = yield* CardStore
  const rects: Array<Rect> = []
  for (const end of ends) {
    if (end._tag === 'point') {
      rects.push({ x: end.x, y: end.y, w: 0, h: 0 })
      continue
    }
    const card = yield* store.get(end.id)
    const column = card?.columnId ? yield* store.get(card.columnId) : undefined
    const placed = column ?? card
    if (placed) {
      rects.push({ x: placed.x, y: placed.y, w: placed.w, h: placed.h })
    }
  }
  if (rects.length === 0) {
    return {}
  }
  const x = Math.min(...rects.map(r => r.x))
  const y = Math.min(...rects.map(r => r.y))
  return { x, y, w: Math.max(...rects.map(r => r.x + r.w)) - x, h: Math.max(...rects.map(r => r.y + r.h)) - y }
})
