import type { Card, CardOf } from '#layers/boards/shared/card'
import type { BoardView } from '#layers/boards/shared/domain'
import { type CardId, makeCardId } from '#layers/boards/shared/ids'
import { applyOpsLocal } from '#layers/boards/shared/local'
import type { Op, OpsResult } from '#layers/boards/shared/ops'
import { conflictCopies } from './sync-conflict'
import { failureOf, isTransient, revisionConflictIds } from './sync-errors'

/**
 * How a board talks to the server, bound to one workspace by whoever builds it (the UI backs
 * it with the api client: `boards.applyOps` and `boards.get`). Failures reject with the api
 * client's `$fetch`-shaped error (see `sync-errors.ts`); a rejection without an HTTP status
 * means the network is down.
 */
export interface SyncTransport {
  readonly getBoard: (id: string) => Promise<BoardView>
  /** `batchId` makes a retried batch idempotent on the server. */
  readonly applyOps: (ops: ReadonlyArray<Op>, batchId?: string) => Promise<OpsResult>
}

export interface SyncState {
  readonly board: CardOf<'board'> | null
  /** The breadcrumb, top-level board first, the board itself last. */
  readonly path: ReadonlyArray<CardOf<'board'>>
  /** Every known card (including ones optimistically moved to other boards). */
  readonly cards: ReadonlyMap<CardId, Card>
}

export interface SyncHooks {
  readonly onChange?: (state: SyncState) => void
  /** Ops the server rejected and that were dropped (after a refetch). */
  readonly onDrop?: (ops: ReadonlyArray<Op>, error: unknown) => void
  /** The server became unreachable (ops are kept and retried) or reachable again (U1). */
  readonly onOffline?: (offline: boolean) => void
  /** U2: conflicting text edits were kept as these new cards. */
  readonly onConflictCopy?: (ids: ReadonlyArray<CardId>) => void
}

export interface RetryOptions {
  readonly baseMs: number
  readonly maxMs: number
}

interface Batch {
  /** Sent as the idempotency key: a retry of a committed batch gets the original result. */
  readonly id: string
  /** The ops as applied locally. */
  readonly ops: ReadonlyArray<Op>
  /** The ops with revs stamped at first send (a retry sends exactly these again). */
  readonly stamped: ReadonlyArray<Op>
  /** Draft bases to refresh once this batch is confirmed. */
  readonly bases: ReadonlyArray<readonly [CardId, DraftBase]>
}

/**
 * The rev an editor's draft was taken at. A content update marked with it (`basedOn`) is sent
 * against that rev, not the latest known one, so an edit by someone else that a live reload
 * brought in meanwhile makes it conflict (409, and the text is kept as a copy). Each confirmed
 * save of the draft moves `rev` to the card's new rev, so its own saves never conflict with
 * each other.
 */
export interface DraftBase {
  rev: number
}

const drafts = new WeakMap<Op, DraftBase>()

/**
 * Marks an op (a non-create, usually `rev: -1`) to be stamped with `base.rev`. Every other op,
 * whatever its `rev`, is stamped with the latest known rev (-1 means "latest"). The mark holds
 * until the op is confirmed (a resend after a conflict on another card keeps it); undoing or
 * redoing the same op object later is stamped with the latest rev again.
 */
export const basedOn = (op: Op, base: DraftBase): Op => {
  drafts.set(op, base)
  return op
}

/** Failures with an HTTP status that are retried (5xx, 408, 429) are given up after this many sends. */
export const MAX_HTTP_ATTEMPTS = 5

/** A load reads the board again at most this many times when our own batches confirm meanwhile. */
const MAX_LOAD_TRIES = 3

const targetOf = (op: Op): CardId => (op._tag === 'create' ? op.card.id as CardId : op.id)

/**
 * Optimistic board sync (D9/D20). Ops apply locally at once, then go to the server in
 * batches with at most one batch in flight. Revs are stamped at send time from the last
 * confirmed revs, so ops queued during a flight are rebased onto the returned revs.
 * On a revision conflict (409, `data.reason: 'revision_conflict'`, the stale cards in
 * `data.ids`) the board is refetched, ops on conflicting cards are dropped and the rest
 * re-applied. Transient failures (U1: no connection, 5xx, 408, 429) keep the batch and retry
 * exactly it (same batch id, so a batch whose response was lost isn't applied twice) with
 * exponential backoff; ops applied meanwhile wait behind it. Failures with an HTTP status
 * (5xx, 408, 429) are given up after `MAX_HTTP_ATTEMPTS` sends: the batch is dropped after a
 * refetch, like any other rejection, so one poisoned batch never blocks later saves. Failures
 * without a status (offline) retry forever. Any other error drops the failed batch after a refetch.
 */
export class BoardSync {
  private state: SyncState = { board: null, path: [], cards: new Map() }
  private revs = new Map<CardId, number>()
  private queue: Array<Op> = []
  private inflight: Array<Op> | null = null
  private retryBatch: Batch | null = null
  private idleWaiters: Array<() => void> = []
  private flushWaiters: Array<() => void> = []
  private timer: ReturnType<typeof setTimeout> | null = null
  private attempts = 0
  /** Consecutive sends the server answered with a retryable HTTP status. */
  private httpFailures = 0
  /** Bumped whenever the local state moves on from what a view read earlier would show. */
  private generation = 0
  private isOffline = false

  constructor(
    private readonly transport: SyncTransport,
    readonly boardId: CardId,
    private hooks: SyncHooks = {},
    private readonly debounceMs = 0,
    private readonly retry: RetryOptions = { baseMs: 1000, maxMs: 30_000 }
  ) {}

  /** A board screen reusing this sync (it still had unsaved changes) takes over the hooks. */
  setHooks(hooks: SyncHooks): void {
    this.hooks = hooks
  }

  /** The last send failed transiently; ops are kept and retried (U1). */
  get offline(): boolean {
    return this.isOffline
  }

  get snapshot(): SyncState {
    return this.state
  }

  /** Cards on this board (canvas + columns). */
  get cards(): ReadonlyArray<Card> {
    return [...this.state.cards.values()].filter(c => c.boardId === this.boardId)
  }

  get pending(): boolean {
    return this.inflight !== null || this.queue.length > 0 || this.retryBatch !== null
  }

  rev(id: CardId): number {
    return this.revs.get(id) ?? 0
  }

  /**
   * (Re)loads the board from the server. Changes not yet confirmed (in flight, waiting for a
   * retry, queued) stay applied on top and stay queued.
   */
  async load(): Promise<void> {
    // A view read before one of our batches committed is stale once that batch confirms:
    // applying it would roll the batch back and the revs with it. Read again (bounded).
    for (let tries = 1; ; tries++) {
      const generation = this.generation
      const view = await this.transport.getBoard(this.boardId)
      if (generation !== this.generation) {
        if (tries < MAX_LOAD_TRIES) {
          continue
        }
        // Still overtaken: keep what we hold (newer) unless we hold nothing; a later reload catches up.
        if (this.state.board) {
          return
        }
      }
      this.reset(view, this.queue, [...(this.inflight ?? []), ...(this.retryBatch?.ops ?? [])])
      return
    }
  }

  /** Applies ops locally now and queues them for the server. Revs are filled in at send time. */
  apply(ops: ReadonlyArray<Op>): void {
    if (ops.length === 0) {
      return
    }
    this.setCards(applyOpsLocal(this.state.cards, ops))
    this.queue.push(...ops)
    this.schedule()
  }

  /** Resolves when nothing is queued or in flight. */
  whenIdle(): Promise<void> {
    if (!this.pending) {
      return Promise.resolve()
    }
    return new Promise(resolve => this.idleWaiters.push(resolve))
  }

  /**
   * Sends the queue right away (skipping the debounce and any retry wait). Resolves when
   * everything is saved, or as soon as a send fails transiently (offline): it never hangs.
   */
  flush(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer)
    }
    this.timer = null
    const done = this.pending ? new Promise<void>(resolve => this.flushWaiters.push(resolve)) : Promise.resolve()
    void this.send()
    return done
  }

  private schedule() {
    if (this.inflight || this.timer) {
      return
    }
    this.timer = setTimeout(() => {
      this.timer = null
      void this.send()
    }, this.debounceMs)
  }

  private stamp(ops: ReadonlyArray<Op>): { stamped: Array<Op>, bases: Array<readonly [CardId, DraftBase]> } {
    const bases: Array<readonly [CardId, DraftBase]> = []
    const stamped = ops.map((op) => {
      if (op._tag === 'create') {
        return op
      }
      const base = drafts.get(op)
      if (base) {
        bases.push([op.id, base])
        return { ...op, rev: base.rev }
      }
      return { ...op, rev: this.rev(op.id) }
    })
    return { stamped, bases }
  }

  private async send(): Promise<void> {
    if (this.inflight) {
      return
    }
    let batch = this.retryBatch
    if (!batch) {
      if (this.queue.length === 0) {
        this.settle()
        return
      }
      batch = { id: makeCardId(), ops: this.queue, ...this.stamp(this.queue) }
      this.queue = []
    }
    this.retryBatch = null
    this.inflight = [...batch.ops]
    try {
      const { results } = await this.transport.applyOps(batch.stamped, batch.id)
      const cards = new Map(this.state.cards)
      for (const { id, rev } of results) {
        this.revs.set(id, rev)
        const card = cards.get(id)
        if (card) {
          cards.set(id, { ...card, rev } as Card)
        }
      }
      for (const [id, base] of batch.bases) {
        const confirmed = results.find(r => r.id === id)
        if (confirmed) {
          base.rev = confirmed.rev
        }
      }
      for (const op of batch.ops) {
        drafts.delete(op)
      }
      this.reachable()
      this.generation++
      this.setCards(cards)
      // The server changed cards this batch didn't name (lines following a moved or trashed
      // card): refetch, or their local copy would carry the new rev with old content. Still
      // counts as in flight, so queued ops wait and are replayed onto the refetched board.
      const sent = new Set(batch.ops.map(targetOf))
      if (results.some(r => !sent.has(r.id))) {
        await this.refresh()
      }
      this.inflight = null
    } catch (error) {
      // No connection is retried forever (the badge and unload warning show it) rather than
      // throwing away what the user wrote. A server that keeps answering with an error status
      // is given up on, or one poisoned batch would block every later save.
      if (isTransient(error) && !this.giveUp(error)) {
        this.retryBatch = batch
        this.inflight = null
        this.retryLater()
        return
      }
      // The recovery counts as in flight: ops applied meanwhile wait in the queue and are
      // replayed onto the refetched board (D20: never two server round-trips at once).
      try {
        await this.recover(batch, error)
      } finally {
        this.inflight = null
      }
    }
    if (this.retryBatch) {
      return // recovery is waiting for the connection
    }
    if (this.queue.length > 0) {
      await this.send()
    } else {
      this.settle()
    }
  }

  /** Counts a failure that carries an HTTP status; true once it has been retried enough. */
  private giveUp(error: unknown): boolean {
    if (failureOf(error).status === null) {
      this.httpFailures = 0
      return false
    }
    if (++this.httpFailures < MAX_HTTP_ATTEMPTS) {
      return false
    }
    // Given up: a batch resent later (the refetch failed) starts a fresh count.
    this.httpFailures = 0
    return true
  }

  /** Best-effort refetch after a successful batch; a failure leaves the local state as it is. */
  private async refresh() {
    try {
      const view = await this.transport.getBoard(this.boardId)
      this.reset(view, this.queue)
    } catch {
      // a later load or conflict refetch catches up
    }
  }

  private async recover(batch: Batch, error: unknown) {
    let view: BoardView
    try {
      view = await this.transport.getBoard(this.boardId)
    } catch (refetchError) {
      if (isTransient(refetchError)) {
        // Lost the connection meanwhile: resend the same batch later; its outcome (and the
        // refetch) is handled then.
        this.retryBatch = batch
        this.retryLater()
        return
      }
      // Can't refetch (board gone): drop everything we hold.
      this.reachable()
      const dropped = [...batch.ops, ...this.queue]
      this.queue = []
      this.notifyDrop(dropped, error)
      return
    }
    this.reachable()
    const stale = revisionConflictIds(error)
    if (stale) {
      const conflicting = new Set<string>(stale)
      const all = [...batch.ops, ...this.queue]
      const keep = all.filter(op => !conflicting.has(targetOf(op)))
      const dropped = all.filter(op => conflicting.has(targetOf(op)))
      const { copies, kept } = conflictCopies(dropped, new Map<CardId, Card>(view.cards.map(c => [c.id, c])))
      this.reset(view, [...keep, ...copies])
      if (copies.length > 0) {
        try {
          this.hooks.onConflictCopy?.(copies.map(targetOf))
        } catch (e) {
          console.error('BoardSync onConflictCopy hook failed', e)
        }
      }
      // A content-only edit that lives on in a copy (or matches the server) isn't lost.
      const lost = dropped.filter(op => !(op._tag === 'update' && kept.has(op.id) && Object.keys(op.set).length === 1 && op.set.content !== undefined))
      if (lost.length > 0) {
        this.notifyDrop(lost, error)
      }
    } else {
      this.reset(view, this.queue)
      this.notifyDrop(batch.ops, error)
    }
  }

  /** The server answered: back online. */
  private reachable() {
    this.attempts = 0
    this.httpFailures = 0
    this.setOffline(false)
  }

  private retryLater() {
    this.attempts++
    this.setOffline(true)
    const delay = Math.min(this.retry.baseMs * 2 ** (this.attempts - 1), this.retry.maxMs)
    this.releaseFlush()
    if (this.timer) {
      clearTimeout(this.timer)
    }
    this.timer = setTimeout(() => {
      this.timer = null
      void this.send()
    }, delay)
  }

  private setOffline(offline: boolean) {
    if (offline === this.isOffline) {
      return
    }
    this.isOffline = offline
    try {
      this.hooks.onOffline?.(offline)
    } catch (e) {
      console.error('BoardSync onOffline hook failed', e)
    }
  }

  private notifyDrop(ops: ReadonlyArray<Op>, error: unknown) {
    try {
      this.hooks.onDrop?.(ops, error)
    } catch (e) {
      console.error('BoardSync onDrop hook failed', e)
    }
  }

  private notifyChange() {
    try {
      this.hooks.onChange?.(this.state)
    } catch (e) {
      console.error('BoardSync onChange hook failed', e)
    }
  }

  /** Server view + `unconfirmed` (sent, not yet acknowledged) + `replay` (becomes the queue). */
  private reset(view: BoardView, replay: ReadonlyArray<Op>, unconfirmed: ReadonlyArray<Op> = []) {
    const base = new Map<CardId, Card>(view.cards.map(c => [c.id, c]))
    base.set(view.board.id, view.board)
    for (const c of [view.board, ...view.path, ...view.cards]) {
      this.revs.set(c.id, c.rev)
    }
    this.generation++
    this.queue = [...replay]
    this.state = { board: view.board, path: view.path, cards: applyOpsLocal(base, [...unconfirmed, ...replay]) }
    this.notifyChange()
  }

  private setCards(cards: Map<CardId, Card>) {
    this.state = { ...this.state, cards }
    this.notifyChange()
  }

  private settle() {
    if (this.pending) {
      return
    }
    const waiters = this.idleWaiters
    this.idleWaiters = []
    waiters.forEach(w => w())
    this.releaseFlush()
  }

  private releaseFlush() {
    const waiters = this.flushWaiters
    this.flushWaiters = []
    waiters.forEach(w => w())
  }
}
