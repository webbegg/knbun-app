import { Context, Effect } from 'effect'
import type { Card } from '../../shared/card'
import { NotFound } from '#layers/core/shared/errors'
import { CardNotFound, IdConflict } from '../domain/errors'
import type { AppliedBatches, BatchRecord, BoardRepository, CardStore, StoredCard } from '../domain/ports'

/**
 * What one batch holds back until it commits: the cards it put or re-projected as they stand
 * now, what each was in the database when the batch first touched it (undefined: it is new),
 * and the batch's record.
 */
interface Overlay {
  readonly rows: Map<string, StoredCard>
  readonly before: Map<string, StoredCard | undefined>
  batch?: BatchRecord
}

/**
 * The running batch's overlay, in the fiber that runs it: batches of different workspaces
 * run at the same time, each in its own fibers, so they never see each other's. A `transaction`
 * inside a batch finds it and joins.
 */
/** Far more than boards nest (D14) plus a column: a chain longer than this is broken, not live. */
const LIVE_DEPTH_MAX = 64

class BatchOverlay extends Context.Reference<Overlay | undefined>('knbun/boards/BatchOverlay', {
  defaultValue: () => undefined
}) {}

/**
 * The card store and applied batches of one workspace and member over `repository`. Every read
 * and write is for that workspace: a card of another workspace reads as missing. Writes are
 * held in the batch's overlay and saved in one commit when the outermost `transaction` ends well.
 */
export function makeBoardStores(repository: BoardRepository, workspaceId: string, actorId: string): { cards: CardStore['Service'], batches: AppliedBatches['Service'] } {
  /** The card as the batch sees it: what it holds, else the database. */
  const read = (id: string): Effect.Effect<StoredCard | undefined> => Effect.flatMap(BatchOverlay, (overlay) => {
    const held = overlay?.rows.get(id)
    return held ? Effect.succeed(held) : Effect.promise(() => repository.find(workspaceId, id))
  })

  /** Notes what the database holds for `id`, the first time the batch touches it. */
  const remember = (overlay: Overlay, id: string) => overlay.before.has(id)
    ? Effect.void
    : Effect.promise(async () => {
        overlay.before.set(id, await repository.find(workspaceId, id))
      })

  const flush = Effect.fn('boards.flush')(function* (overlay: Overlay) {
    const writes = [...overlay.rows.values()].map(row => ({ row, isNew: overlay.before.get(row.card.id) === undefined }))
    if (writes.length === 0 && overlay.batch === undefined) {
      return
    }
    const outcome = yield* Effect.promise(() => repository.commit(workspaceId, writes, overlay.batch))
    if (outcome === 'ok') {
      return
    }
    // Something it points at went meanwhile: none of it was saved. Say what it was.
    if (outcome === 'gone') {
      return yield* new CardNotFound({ id: writes[0]?.row.card.id ?? '' })
    }
    if (outcome === 'actorGone') {
      // As a non-member is answered: the member's account is gone.
      return yield* new NotFound({ message: 'Workspace not found' })
    }
    if ('missing' in outcome) {
      return yield* new CardNotFound({ id: outcome.missing })
    }
    return yield* new IdConflict({ id: outcome.conflict })
  })

  const transaction = <A, E, R>(self: Effect.Effect<A, E, R>): Effect.Effect<A, E | IdConflict | CardNotFound | NotFound, R> =>
    Effect.flatMap(BatchOverlay, (outer): Effect.Effect<A, E | IdConflict | CardNotFound | NotFound, R> => {
      if (outer !== undefined) {
        return self
      }
      const overlay: Overlay = { rows: new Map(), before: new Map() }
      return self.pipe(
        Effect.provideService(BatchOverlay, overlay),
        Effect.tap(() => flush(overlay))
      )
    })

  /** Runs `use` over the batch's overlay; outside a batch, in a batch of its own, saved at once. */
  const holding = <A>(use: (overlay: Overlay) => Effect.Effect<A>): Effect.Effect<A> =>
    Effect.flatMap(BatchOverlay, overlay => overlay !== undefined
      ? use(overlay)
      : Effect.orDie(transaction(Effect.flatMap(BatchOverlay, held => use(held!)))))

  /** Sets the project of these cards in the batch (a moved subtree). */
  const assignProject = Effect.fn('boards.assignProject')(function* (overlay: Overlay, ids: ReadonlyArray<string>, projectId: string | null) {
    for (const id of ids) {
      yield* remember(overlay, id)
      const current = overlay.rows.get(id) ?? overlay.before.get(id)
      if (current) {
        overlay.rows.set(id, { ...current, projectId })
      }
    }
  })

  /** Everything below a card as the batch sees it: a board's cards, a column's children, and so on down (trashed ones too). */
  const below = Effect.fn('boards.below')(function* (root: Card) {
    const found = new Map<string, Card>()
    const queue = [root]
    for (let next = queue.pop(); next !== undefined; next = queue.pop()) {
      const children = next.type === 'board'
        ? yield* cards.listByBoard(next.id)
        : next.type === 'column' ? yield* cards.listByColumn(next.id) : []
      for (const child of children) {
        if (child.id !== root.id && !found.has(child.id)) {
          found.set(child.id, child)
          queue.push(child)
        }
      }
    }
    return [...found.values()]
  })

  /**
   * How many cards the batch makes live (D14) minus how many it makes not live. Only the cards
   * it holds and what lies below them can change, since a card is live by the cards above it:
   * each is judged before (the database, untouched until the commit) and after (the batch).
   */
  const liveChange = Effect.fn('boards.liveChange')(function* (overlay: Overlay) {
    const affected = new Set<string>(overlay.rows.keys())
    for (const { card } of overlay.rows.values()) {
      for (const child of yield* below(card)) {
        affected.add(child.id)
      }
    }
    const isLive = (find: (id: string) => Effect.Effect<StoredCard | undefined>) => {
      const known = new Map<string, boolean>()
      const judge = (id: string, depth: number): Effect.Effect<boolean> => {
        const cached = known.get(id)
        if (cached !== undefined) {
          return Effect.succeed(cached)
        }
        return Effect.flatMap(find(id), (row) => {
          if (!row || row.card.deletedAt !== null || depth > LIVE_DEPTH_MAX) {
            return Effect.succeed(false)
          }
          const above = row.card.columnId ?? row.card.boardId
          return above === null ? Effect.succeed(true) : judge(above, depth + 1)
        }).pipe(Effect.tap(live => Effect.sync(() => known.set(id, live))))
      }
      return (id: string) => judge(id, 0)
    }
    const before = isLive(id => Effect.promise(() => repository.find(workspaceId, id)))
    const after = isLive(read)
    let change = 0
    for (const id of affected) {
      change += ((yield* after(id)) ? 1 : 0) - ((yield* before(id)) ? 1 : 0)
    }
    return change
  })

  /** The cards of the database that match, with the batch's own cards over them. */
  const listing = (matches: (card: Card) => boolean, load: () => Promise<StoredCard[]>): Effect.Effect<ReadonlyArray<Card>> =>
    Effect.flatMap(Effect.promise(load), stored => Effect.map(BatchOverlay, (overlay) => {
      if (overlay === undefined) {
        return stored.map(row => row.card)
      }
      const merged = stored.filter(row => !overlay.rows.has(row.card.id)).map(row => row.card)
      for (const { card } of overlay.rows.values()) {
        if (matches(card)) {
          merged.push(card)
        }
      }
      return merged
    }))

  const cards: CardStore['Service'] = {
    get: id => Effect.map(read(id), row => row?.card),
    listByBoard: boardId => listing(card => card.boardId === boardId, () => repository.listByBoard(workspaceId, boardId)),
    listByColumn: columnId => listing(card => card.columnId === columnId, () => repository.listByColumn(workspaceId, columnId)),
    listTrashed: () => listing(card => card.deletedAt !== null, () => repository.listTrashed(workspaceId)),
    countLive: () => Effect.flatMap(Effect.promise(() => repository.countLive(workspaceId)), stored => Effect.flatMap(BatchOverlay, overlay => overlay === undefined
      ? Effect.succeed(stored)
      : Effect.map(liveChange(overlay), change => stored + change))),
    projectOf: id => Effect.map(read(id), row => row && row.projectId),
    createdBy: id => Effect.map(read(id), row => row && row.createdBy),
    put: (card, options) => holding(Effect.fn('boards.put')(function* (overlay) {
      yield* remember(overlay, card.id)
      const previous = overlay.rows.get(card.id) ?? overlay.before.get(card.id)
      // A new card is of its board's project, made by the actor; a top-level board gets its project from its maker.
      let projectId = previous
        ? previous.projectId
        : card.boardId === null ? options?.projectId ?? null : (yield* read(card.boardId))?.projectId ?? null
      // A card that changes board takes the project of the root it lands under, with everything below it.
      let moved = false
      if (previous && card.boardId !== null && card.boardId !== previous.card.boardId) {
        const target = (yield* read(card.boardId))?.projectId
        if (target !== undefined && target !== previous.projectId) {
          projectId = target
          moved = true
        }
      }
      overlay.rows.set(card.id, { card, projectId, createdBy: previous ? previous.createdBy : actorId })
      if (moved) {
        yield* assignProject(overlay, (yield* below(card)).map(c => c.id), projectId)
      }
    })),
    transaction
  }

  const batches: AppliedBatches['Service'] = {
    get: batchId => Effect.flatMap(BatchOverlay, (overlay) => {
      const held = overlay?.batch
      return held?.batchId === batchId
        ? Effect.succeed({ result: held.result, opsHash: held.opsHash })
        : Effect.promise(() => repository.findBatch(workspaceId, actorId, batchId))
    }),
    remember: (batchId, opsHash, result, at) => holding(overlay => Effect.sync(() => {
      overlay.batch = { actorId, batchId, opsHash, result, appliedAt: at }
    }))
  }

  return { cards, batches }
}
