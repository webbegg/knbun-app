import { Cause, Clock, Effect, Exit } from 'effect'
import { Invalid, NotFound } from '#layers/core/shared/errors'
import { LiveUpdates } from '#layers/core/server/realtime/live-updates'
import { Workspaces } from '#layers/workspace/server/domain/ports'
import { Projects } from '#layers/projects/server/domain/ports'
import { canDeleteProjects } from '#layers/projects/shared/projects'
import type { Card, CardOf, RefKind } from '../../shared/card'
import { BOARD_MARKDOWN_MAX, boardMarkdown } from '../../shared/board-markdown'
import { newCard } from '../../shared/defaults'
import { DEFAULT_BOARD_TITLE } from '../../shared/domain'
import type { BoardFilter, BoardSummary, BoardView, NewBoardInput } from '../../shared/domain'
import { makeCardId } from '../../shared/ids'
import type { CardId } from '../../shared/ids'
import { BATCH_KEEP_HOURS, NOTE_TEXT_MAX, TRASH_DAYS } from '../../shared/limits'
import type { OpsRequest, OpsResult } from '../../shared/ops'
import { InvalidOp } from '../domain/errors'
import { AppliedBatches, BoardActor, Boards, BoardsLimits, BoardStores, BoardWriteLock, CardStore, ContentCodec, RefResolver } from '../domain/ports'
import { REF_SEARCH_LIMIT, REF_TARGETS_MAX } from '../../shared/refs'
import type { RefTarget, ResolvedRef } from '../../shared/refs'
import { applyOps, applyOpsOnce } from './apply-ops'
import { requireBoard } from './tree'

/** The actor's membership. Outsiders get not_found so slugs can't be probed. */
const requireMember = Effect.fn('boards.requireMember')(function* (actorId: string, slug: string) {
  const membership = yield* (yield* Workspaces).findMembership(slug, actorId)
  if (!membership) {
    return yield* new NotFound({ message: 'Workspace not found' })
  }
  return membership
})

/** The project must be of this workspace; visibility follows the projects service. */
const requireProject = Effect.fn('boards.requireProject')(function* (workspaceId: string, projectId: string) {
  const project = yield* (yield* Projects).find(workspaceId, projectId, [])
  if (!project) {
    return yield* new NotFound({ message: 'Project not found' })
  }
  return project
})

/** Runs `effect` over the workspace's stores for the member acting, under the workspace's write lock. */
const writing = <A, E, R>(workspaceId: string, actor: { id: string, canDeleteBoards: boolean }, effect: Effect.Effect<A, E, R>) =>
  Effect.flatMap(BoardWriteLock, lock => lock.serialize(workspaceId, reading(workspaceId, actor, effect)))

/** Runs `effect` over the workspace's stores for the member acting. */
const reading = <A, E, R>(workspaceId: string, actor: { id: string, canDeleteBoards: boolean }, effect: Effect.Effect<A, E, R>) =>
  Effect.flatMap(BoardStores, stores => Effect.flatMap(stores.open(workspaceId, actor.id), ({ cards, batches }) => effect.pipe(
    Effect.provideService(CardStore, cards),
    Effect.provideService(AppliedBatches, batches),
    Effect.provideService(BoardActor, { ...actor, workspaceId })
  )))

/** Tells members' open apps which boards changed. Nothing to say, nothing sent. */
const announce = (workspaceId: string, boardIds: ReadonlyArray<string>) =>
  boardIds.length === 0
    ? Effect.void
    : Effect.flatMap(LiveUpdates, live => live.boardsChanged(workspaceId, { boardIds: [...boardIds] }))

/** Ref targets as the member sees them (phase 2 S2, D16): one answer per target, in order. */
export const resolveRefs = Effect.fn('boards.resolveRefs')(function* (actorId: string, slug: string, targets: ReadonlyArray<RefTarget>) {
  const { workspace } = yield* requireMember(actorId, slug)
  if (targets.length > REF_TARGETS_MAX) {
    return yield* new Invalid({ message: `At most ${REF_TARGETS_MAX} refs at a time` })
  }
  return yield* (yield* RefResolver).resolve(workspace.id, actorId, targets)
})

/** What the member could point a ref card at, issues first, at most REF_SEARCH_LIMIT. */
export const searchRefTargets = Effect.fn('boards.searchRefTargets')(function* (actorId: string, slug: string, query: string) {
  const { workspace } = yield* requireMember(actorId, slug)
  return yield* (yield* RefResolver).search(workspace.id, actorId, query, REF_SEARCH_LIMIT)
})

/** The live top-level boards of the workspace, by title. */
export const listBoards = Effect.fn('boards.list')(function* (actorId: string, slug: string, filter: BoardFilter) {
  const { workspace } = yield* requireMember(actorId, slug)
  if (filter.projectId) {
    yield* requireProject(workspace.id, filter.projectId)
  }
  return yield* (yield* Boards).listTopLevel(workspace.id, filter)
})

/**
 * Any member may. The board is top-level, for the workspace or for one of its projects (fixed
 * now). It counts against the workspace's card limit like any card.
 */
export const createBoard = Effect.fn('boards.create')(function* (actorId: string, slug: string, input: NewBoardInput) {
  const { workspace, role } = yield* requireMember(actorId, slug)
  const projectId = input.projectId ?? null
  if (projectId !== null) {
    yield* requireProject(workspace.id, projectId)
  }
  const limits = yield* BoardsLimits
  const now = yield* Clock.currentTimeMillis
  const id = makeCardId(now)
  const title = input.title ?? DEFAULT_BOARD_TITLE
  const board: CardOf<'board'> = {
    id,
    type: 'board',
    boardId: null,
    columnId: null,
    order: '',
    x: 0,
    y: 0,
    w: 0,
    h: 0,
    z: 0,
    color: null,
    content: { title, icon: null },
    rev: 1,
    createdAt: now,
    updatedAt: now,
    deletedAt: null
  }
  yield* writing(workspace.id, { id: actorId, canDeleteBoards: canDeleteProjects(role) }, Effect.gen(function* () {
    const store = yield* CardStore
    yield* store.transaction(Effect.gen(function* () {
      yield* store.put(board, { projectId })
      if ((yield* store.countLive()) > limits.maxCardsPerWorkspace) {
        return yield* new InvalidOp({ reason: `A workspace can have up to ${limits.maxCardsPerWorkspace} cards. Delete some you no longer need first.` })
      }
    }))
  })).pipe(Effect.catchTag('CardNotFound', () => new NotFound({ message: 'Project not found' })))
  yield* announce(workspace.id, [id])
  return { id, title, icon: null, projectId, createdBy: actorId, createdAt: now, updatedAt: now } satisfies BoardSummary
})

/** A live board with its breadcrumb (top-level board first) and the cards on it that are not trashed. */
export const getBoard = Effect.fn('boards.get')(function* (actorId: string, slug: string, boardId: string) {
  const { workspace, role } = yield* requireMember(actorId, slug)
  return yield* reading(workspace.id, { id: actorId, canDeleteBoards: canDeleteProjects(role) }, Effect.gen(function* () {
    const store = yield* CardStore
    const { board, path } = yield* requireBoard(boardId as CardId)
    const all = yield* store.listByBoard(board.id)
    const trashedColumns = new Set(all.filter(c => c.type === 'column' && c.deletedAt !== null).map(c => c.id))
    const cards: Card[] = all.filter(c => c.deletedAt === null && (c.columnId === null || !trashedColumns.has(c.columnId)))
    return { board, path, projectId: (yield* store.projectOf(board.id)) ?? null, cards } satisfies BoardView
  }))
})

/**
 * Any member may apply a batch of ops, under the write lock; it is all or nothing. With a
 * `batchId`, a retry of the same member's batch in this workspace gets the first result. What
 * changed is announced once per applied batch, never for a replay.
 */
export const applyBoardOps = Effect.fn('boards.applyOps')(function* (actorId: string, slug: string, request: OpsRequest) {
  const { workspace, role } = yield* requireMember(actorId, slug)
  const applied = yield* writing(
    workspace.id,
    { id: actorId, canDeleteBoards: canDeleteProjects(role) },
    request.batchId === undefined ? applyOps(request.ops) : applyOpsOnce(request.batchId, request.ops)
  )
  yield* announce(workspace.id, applied.boardIds)
  return { results: applied.results } satisfies OpsResult
})

/** Characters of a card search query (phase 2 S4), as for documents. */
export const CARD_QUERY_MIN = 2
export const CARD_QUERY_MAX = 100
const CARD_SEARCH_LIMIT = 20
const SNIPPET_MAX = 200
/** Gap between the rightmost card and a card added beside it (D9). */
const ADD_GAP = 40

/** At most SNIPPET_MAX characters of `text` around the first case-insensitive match of `query`. */
const snippetOf = (text: string, query: string) => {
  const flat = text.replace(/\s+/g, ' ').trim()
  if (flat.length <= SNIPPET_MAX) {
    return flat
  }
  const at = Math.max(0, flat.toLowerCase().indexOf(query.toLowerCase()))
  const start = Math.max(0, Math.min(at - Math.floor((SNIPPET_MAX - query.length) / 2), flat.length - SNIPPET_MAX + 2))
  const piece = flat.slice(start, start + SNIPPET_MAX - 2)
  return `${start > 0 ? '…' : ''}${piece}${start + piece.length < flat.length ? '…' : ''}`.slice(0, SNIPPET_MAX)
}

/**
 * Live cards whose text contains `query` (S4), newest first, at most 20, each with its board's
 * title and a snippet. A top-level board is its own board.
 */
export const searchBoardCards = Effect.fn('boards.searchCards')(function* (actorId: string, slug: string, query: string) {
  const { workspace } = yield* requireMember(actorId, slug)
  const q = query.trim()
  if (q.length < CARD_QUERY_MIN || q.length > CARD_QUERY_MAX) {
    return yield* new Invalid({ message: `A search is ${CARD_QUERY_MIN} to ${CARD_QUERY_MAX} characters` })
  }
  const boards = yield* Boards
  const hits = yield* boards.searchCards(workspace.id, q, CARD_SEARCH_LIMIT)
  const titles = new Map<string, string>()
  for (const boardId of new Set(hits.map(hit => hit.boardId ?? hit.id))) {
    const found = yield* boards.find(workspace.id, boardId)
    titles.set(boardId, found?.card.type === 'board' ? found.card.content.title : '')
  }
  return hits.map((hit) => {
    const boardId = hit.boardId ?? hit.id
    return { id: hit.id, type: hit.type, boardId, boardTitle: titles.get(boardId) ?? '', snippet: snippetOf(hit.text, q) }
  })
})

/** The boards with a live ref card to the item (S7), by title. */
export const boardBacklinks = Effect.fn('boards.backlinks')(function* (actorId: string, slug: string, kind: RefKind, targetId: string) {
  const { workspace } = yield* requireMember(actorId, slug)
  return yield* (yield* Boards).backlinks(workspace.id, kind, targetId)
})

/** A live board as Markdown for an agent (S4, D6), its refs as the reader sees them; `wrap` counts in the limit. */
export const readBoard = Effect.fn('boards.read')(function* (actorId: string, slug: string, boardId: string, wrap?: (markdown: string) => string) {
  const view = yield* getBoard(actorId, slug, boardId)
  // Each target once, REF_TARGETS_MAX at a time, so no lookup grows with the board (review R4-001).
  const unique = new Map<string, RefTarget>()
  for (const c of view.cards) {
    if (c.type === 'ref') {
      unique.set(`${c.content.kind}:${c.content.targetId}`, { kind: c.content.kind, targetId: c.content.targetId })
    }
  }
  const targets = [...unique.values()]
  const refs: ResolvedRef[] = []
  for (let i = 0; i < targets.length; i += REF_TARGETS_MAX) {
    refs.push(...yield* resolveRefs(actorId, slug, targets.slice(i, i + REF_TARGETS_MAX)))
  }
  return boardMarkdown(view, refs, BOARD_MARKDOWN_MAX, wrap)
})

/** The longest Markdown addCard parses: twice the note's text limit, room for the syntax. */
const NOTE_MARKDOWN_MAX = 2 * NOTE_TEXT_MAX

/** A card an agent adds (S5): a note from Markdown or a ref, on a board or at the end of one of its columns. */
export interface AddCardInput {
  readonly boardId: string
  readonly columnId?: string
  readonly note?: string
  readonly ref?: RefTarget
}

/**
 * Adds one card through the ops path (D8), so the lock, the checks, the limits and the live
 * update all apply; never touches another card. Off a column it goes right of the board's
 * canvas cards (lines and column children left out), level with the topmost (D9). Returns its id.
 */
export const addCard = Effect.fn('boards.addCard')(function* (actorId: string, slug: string, input: AddCardInput) {
  if ((input.note === undefined) === (input.ref === undefined)) {
    return yield* new Invalid({ message: 'Give either a note or a ref' })
  }
  // Markdown is never parsed past what could fit; the exact text limit is apply-ops' (review R3-002).
  if (input.note !== undefined && input.note.length > NOTE_MARKDOWN_MAX) {
    return yield* new Invalid({ message: `A note's Markdown is at most ${NOTE_MARKDOWN_MAX} characters` })
  }
  const view = yield* getBoard(actorId, slug, input.boardId)
  const columnId = (input.columnId as CardId | undefined) ?? null
  let place = { x: 0, y: 0 }
  if (columnId === null) {
    const placed = view.cards.filter(c => c.columnId === null && c.type !== 'line')
    if (placed.length > 0) {
      place = { x: Math.max(...placed.map(c => c.x + c.w)) + ADD_GAP, y: Math.min(...placed.map(c => c.y)) }
    }
  }
  const type = input.note !== undefined ? 'note' : 'ref'
  const content = input.note !== undefined
    ? { doc: (yield* ContentCodec).fromMarkdown(input.note), markdown: '', text: '' }
    : input.ref!
  const card = newCard(type, { boardId: view.board.id, columnId, content: content as never })
  yield* applyBoardOps(actorId, slug, { ops: [{ _tag: 'create', card: { ...card, ...place } }] })
  return card.id
})

/**
 * Over all workspaces: deletes the cards trashed more than TRASH_DAYS ago with everything inside
 * them, and forgets applied batches older than BATCH_KEEP_HOURS. The cards go with every board
 * write held off, so a restore racing the purge either ran first or finds the card gone.
 * The two run on their own: when one fails the other's work still stands and is reported
 * before the failure is raised.
 */
export const purgeBoards = Effect.fn('boards.purge')(function* () {
  const now = yield* Clock.currentTimeMillis
  const boards = yield* Boards
  const cardsExit = yield* Effect.exit((yield* BoardWriteLock).exclusive(boards.purgeTrashedBefore(now - TRASH_DAYS * 86_400_000)))
  const batchesExit = yield* Effect.exit(boards.pruneBatchesBefore(now - BATCH_KEEP_HOURS * 3_600_000))
  if (Exit.isSuccess(cardsExit) && Exit.isSuccess(batchesExit)) {
    return { cards: cardsExit.value, batches: batchesExit.value }
  }
  const done = [
    Exit.isSuccess(cardsExit) && cardsExit.value > 0 ? `${cardsExit.value} trashed board card(s)` : undefined,
    Exit.isSuccess(batchesExit) && batchesExit.value > 0 ? `${batchesExit.value} applied batch(es)` : undefined
  ].filter(part => part !== undefined)
  if (done.length > 0) {
    yield* Effect.sync(() => console.info(`[knbun] purged ${done.join(' and ')} (the other half of the boards purge failed)`))
  }
  return yield* Effect.failCause(Exit.isFailure(cardsExit) ? cardsExit.cause : Exit.isFailure(batchesExit) ? batchesExit.cause : Cause.empty)
})
