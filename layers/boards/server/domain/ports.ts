import { Context } from 'effect'
import type { Effect } from 'effect'
import type { NotFound } from '#layers/core/shared/errors'
import type { Effectful } from '#layers/core/server/db/port'
import type { Card, CardType, RefKind } from '../../shared/card'
import type { ContentCodecShape } from '../../shared/codec'
import type { CardId } from '../../shared/ids'
import type { BoardsLimitValues } from '../../shared/limits'
import type { OpsResult } from '../../shared/ops'
import type { RefSearchHit, RefTarget, ResolvedRef } from '../../shared/refs'
import type { BoardFilter, BoardSummary } from '../../shared/domain'
import type { CardNotFound, IdConflict } from './errors'

/** A card as stored: its project (the root board's) and who made it come with it. */
export interface StoredCard {
  card: Card
  /** Null for a board of the workspace itself. */
  projectId: string | null
  createdBy: string | null
}

/** One card to save in a commit; `isNew`: it does not exist yet (an insert, not an update). */
export interface CardWrite {
  row: StoredCard
  isNew: boolean
}

/** The record of an applied batch, saved with it. */
export interface BatchRecord {
  actorId: string
  batchId: string
  opsHash: string
  result: OpsResult
  /** Epoch ms. */
  appliedAt: number
}

/**
 * `conflict`: a new card's id exists already (in any workspace). `missing`: the board or column
 * with this id, which the batch points at, is gone. `actorGone`: the acting member's account is
 * gone. `gone`: some other reference is gone (a project).
 */
/** A card found by search: where it is and its text (`plainTextOf`). */
export interface CardHit { id: string, type: CardType, /** Null for a top-level board. */ boardId: string | null, text: string, updatedAt: number }

/** A board named by id and title. */
export interface BoardRef { id: string, title: string }

export type CommitOutcome = 'ok' | 'gone' | 'actorGone' | { conflict: string } | { missing: string }

/**
 * Cards and applied batches. Every method but the two purges is for one workspace: a card of
 * another workspace is as good as missing. `commit` is one batch (one transaction): all of it or none.
 */
export interface BoardRepository {
  find(workspaceId: string, id: string): Promise<StoredCard | undefined>
  /** Every card whose board is `boardId`, trashed ones and column children included. */
  listByBoard(workspaceId: string, boardId: string): Promise<StoredCard[]>
  /** Every card in the column, trashed ones included. */
  listByColumn(workspaceId: string, columnId: string): Promise<StoredCard[]>
  listTrashed(workspaceId: string): Promise<StoredCard[]>
  /** Live cards (D14), boards included: neither they nor a board or column above them in the trash. */
  countLive(workspaceId: string): Promise<number>
  /** Live top-level boards, by title. */
  listTopLevel(workspaceId: string, filter: BoardFilter): Promise<BoardSummary[]>
  /**
   * Live cards (D14: neither they nor a board or column above them trashed) whose text contains
   * `query` (any case, `%` and `_` plain), newest first, at most `limit`.
   */
  searchCards(workspaceId: string, query: string, limit: number): Promise<CardHit[]>
  /** The boards holding a live ref card to the item (D14), once each, by title. */
  backlinks(workspaceId: string, kind: RefKind, targetId: string): Promise<BoardRef[]>
  findBatch(workspaceId: string, actorId: string, batchId: string): Promise<{ result: OpsResult, opsHash: string } | undefined>
  /** Inserts the new cards first, then updates the others, then records the batch. */
  commit(workspaceId: string, writes: CardWrite[], batch?: BatchRecord): Promise<CommitOutcome>
  /** Over all workspaces: deletes cards trashed before `cutoff` (ms) with everything inside them. Returns how many it deleted itself. */
  purgeTrashedBefore(cutoff: number): Promise<number>
  /** Over all workspaces: forgets batches applied before `cutoff` (ms). */
  pruneBatchesBefore(cutoff: number): Promise<number>
}

export class Boards extends Context.Service<Boards, Effectful<BoardRepository>>()('knbun/boards/Boards') {}

/**
 * What ref cards point at (phase 2 D3, D16): issues through the viewer's teams only, documents
 * and ideas of the workspace.
 */
export interface RefRepository {
  /** The target is in the workspace (an issue live or trashed, of one of the actor's teams). */
  exists(workspaceId: string, actorId: string, kind: RefKind, id: string): Promise<boolean>
  /** One answer per target, in order; a trashed issue, or one the viewer can't see, is not found. */
  resolve(workspaceId: string, viewerId: string, targets: ReadonlyArray<RefTarget>): Promise<ResolvedRef[]>
  /** Issues (by title or identifier, not trashed), then documents, then ideas (by title), at most `limit`. */
  search(workspaceId: string, viewerId: string, query: string, limit: number): Promise<RefSearchHit[]>
}

/** The check apply-ops runs on a ref's target (D2). */
export class RefTargets extends Context.Service<RefTargets, Pick<Effectful<RefRepository>, 'exists'>>()('knbun/boards/RefTargets') {}

/** Ref targets as a viewer sees them, and the search for new ones (S2). */
export class RefResolver extends Context.Service<RefResolver, Pick<Effectful<RefRepository>, 'resolve' | 'search'>>()('knbun/boards/RefResolver') {}

/**
 * The cards of one workspace, as the ops code reads and writes them. Storage failures are
 * defects. `transaction` holds every `put` of its effect back and saves them,
 * with the batch record, in one commit when the effect succeeds; when it fails nothing is
 * written. Reads inside it see what it holds. A nested `transaction` joins the outer one.
 */
export class CardStore extends Context.Service<CardStore, {
  readonly get: (id: CardId) => Effect.Effect<Card | undefined>
  /** Every card whose `boardId` is `boardId` (including trashed ones and column children). */
  readonly listByBoard: (boardId: CardId) => Effect.Effect<ReadonlyArray<Card>>
  /** Every card whose `columnId` is `columnId` (including trashed ones). */
  readonly listByColumn: (columnId: CardId) => Effect.Effect<ReadonlyArray<Card>>
  /** Every card with `deletedAt` set. */
  readonly listTrashed: () => Effect.Effect<ReadonlyArray<Card>>
  /** Live cards (D14), as the transaction would leave them: a trashed board or column takes what is in it along. */
  readonly countLive: () => Effect.Effect<number>
  /** The project a card belongs to (null: none); undefined if there is no such card. */
  readonly projectOf: (id: CardId) => Effect.Effect<string | null | undefined>
  /** Who made the card (null: their account is gone); undefined if there is no such card. */
  readonly createdBy: (id: CardId) => Effect.Effect<string | null | undefined>
  /**
   * Insert or replace. A new card takes its board's project and the actor as creator;
   * `projectId` only matters for a new top-level board. A card whose `boardId` changes to a
   * board under a root of another project takes that project, with everything below it
   * (trashed cards included).
   */
  readonly put: (card: Card, options?: { readonly projectId?: string | null }) => Effect.Effect<void>
  /**
   * `IdConflict`: a new id exists already. `CardNotFound`: a board or column the batch points at is gone.
   * `NotFound`: the acting member's account is gone (answered as a non-member is).
   */
  readonly transaction: <A, E, R>(self: Effect.Effect<A, E, R>) => Effect.Effect<A, E | IdConflict | CardNotFound | NotFound, R>
}>()('knbun/boards/CardStore') {}

/**
 * Results of applied op batches by client batch id (of one member in one workspace), so a
 * retried batch is answered with its first result. `remember` inside a card transaction is
 * saved with it.
 */
export class AppliedBatches extends Context.Service<AppliedBatches, {
  /** `opsHash` fingerprints the ops the id was first used with. */
  readonly get: (batchId: string) => Effect.Effect<{ readonly result: OpsResult, readonly opsHash: string } | undefined>
  readonly remember: (batchId: string, opsHash: string, result: OpsResult, at: number) => Effect.Effect<void>
}>()('knbun/boards/AppliedBatches') {}

/** Builds the stores for one workspace and the member acting in it. */
export class BoardStores extends Context.Service<BoardStores, {
  readonly open: (workspaceId: string, actorId: string) => Effect.Effect<{
    readonly cards: CardStore['Service']
    readonly batches: AppliedBatches['Service']
  }>
}>()('knbun/boards/BoardStores') {}

/** TipTap JSON to markdown and plain text. */
export class ContentCodec extends Context.Service<ContentCodec, ContentCodecShape>()('knbun/boards/ContentCodec') {}

/** Who is applying ops: the rule for top-level boards needs the member and whether their role may delete them. */
export class BoardActor extends Context.Service<BoardActor, {
  readonly id: string
  /** The workspace the ops are for. */
  readonly workspaceId: string
  /** Owners and admins (the `canDeleteProjects` rule). */
  readonly canDeleteBoards: boolean
}>()('knbun/boards/BoardActor') {}

/** Limits a test may lower. */
export class BoardsLimits extends Context.Service<BoardsLimits, BoardsLimitValues>()('knbun/boards/BoardsLimits') {}

/**
 * Serializes board writes per workspace: the reads that decide a batch and its commit run
 * under it. `exclusive` waits for every write to finish and holds them all off, for the purge.
 */
export class BoardWriteLock extends Context.Service<BoardWriteLock, {
  readonly serialize: <A, E, R>(workspaceId: string, effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>
  readonly exclusive: <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>
}>()('knbun/boards/BoardWriteLock') {}
