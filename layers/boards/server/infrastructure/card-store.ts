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
class BatchOverlay extends Context.Reference<Overlay | undefined>('knbun/boards/BatchOverlay', {
  defaultValue: () => undefined
}) {}

/**
 * The card store and applied batches of one workspace and member over `repository`. Every read
 * and write is for that workspace: a card of another workspace reads as missing. Writes are
 * held in the batch's overlay and saved in one commit when the outermost `transaction` ends well.
 */
/**
 * Whether a card is live (D14) as `find` sees the cards: it and every board or column above it
 * are there and not trashed. Answers are remembered for the whole chain walked; a chain that
 * loops (which moves refuse) is not live.
 */
export function liveness(find: (id: string) => Effect.Effect<Card | undefined>) {
  const known = new Map<string, boolean>()
  return Effect.fn('boards.isLive')(function* (id: string) {
    const chain: string[] = []
    let live: boolean | undefined
    for (let next: string | null = id; live === undefined;) {
      if (next === null) {
        live = true
        break
      }
      const cached = known.get(next)
      if (cached !== undefined) {
        live = cached
        break
      }
      if (chain.includes(next)) {
        live = false
        break
      }
      chain.push(next)
      const card: Card | undefined = yield* find(next)
      if (!card || card.deletedAt !== null) {
        // what is above a missing or trashed card doesn't matter: it and all below are not live
        known.set(next, false)
        chain.pop()
        live = false
        break
      }
      next = card.columnId ?? card.boardId
    }
    for (const walked of chain) {
      known.set(walked, live)
    }
    return live
  })
}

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
   * How many cards the batch makes live (D14) minus how many it makes not live, each judged
   * before (the database, untouched until the commit) and after (the batch). A card is live by
   * the cards above it, so only the batch's own cards can change, and the cards below one whose
   * own state changed: those are loaded a board or column at a time and judged from memory.
   */
  const liveChange = Effect.fn('boards.liveChange')(function* (overlay: Overlay) {
    const loaded = new Map<string, Card>()
    const before = liveness(id => overlay.before.has(id)
      ? Effect.succeed(overlay.before.get(id)?.card)
      : loaded.has(id) ? Effect.succeed(loaded.get(id)) : Effect.map(Effect.promise(() => repository.find(workspaceId, id)), row => row?.card))
    const after = liveness(id => overlay.rows.has(id) || !loaded.has(id) ? Effect.map(read(id), row => row?.card) : Effect.succeed(loaded.get(id)))
    const affected = new Set<string>(overlay.rows.keys())
    for (const { card } of overlay.rows.values()) {
      if (affected.has(card.id) && loaded.has(card.id)) {
        continue // already below another card whose state changed
      }
      if ((yield* before(card.id)) !== (yield* after(card.id))) {
        for (const child of yield* below(card)) {
          loaded.set(child.id, child)
          affected.add(child.id)
        }
      }
    }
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
