import { Effect } from 'effect'
import type { Card, CardOf } from '../../shared/card'
import type { CardId } from '../../shared/ids'
import { BoardNotFound, CardNotFound } from '../domain/errors'
import { CardStore } from '../domain/ports'

/** The board chain from the top-level board down to `boardId` (inclusive). Fails if any link is missing. */
export const ancestors = Effect.fn('boards.ancestors')(function* (boardId: CardId) {
  const store = yield* CardStore
  const path: Array<CardOf<'board'>> = []
  const seen = new Set<CardId>()
  let id: CardId | null = boardId
  while (id !== null) {
    if (seen.has(id)) {
      return yield* new BoardNotFound({ id: boardId })
    }
    seen.add(id)
    const card: Card | undefined = yield* store.get(id)
    if (!card || card.type !== 'board') {
      return yield* new BoardNotFound({ id: boardId })
    }
    path.unshift(card)
    id = card.boardId
  }
  return path
})

/** A card counts as trashed when it, its column or any ancestor board is in the trash. */
export const isTrashed = Effect.fn('boards.isTrashed')(function* (card: Card) {
  const store = yield* CardStore
  if (card.deletedAt !== null) {
    return true
  }
  if (card.columnId !== null) {
    const column = yield* store.get(card.columnId)
    if (!column || column.deletedAt !== null) {
      return true
    }
  }
  if (card.boardId === null) {
    return false
  }
  const path = yield* Effect.result(ancestors(card.boardId))
  if (path._tag === 'Failure') {
    return true
  }
  return path.success.some(b => b.deletedAt !== null)
})

/** A live (existing, non-trashed) board. */
export const requireBoard = Effect.fn('boards.requireBoard')(function* (id: CardId) {
  const path = yield* ancestors(id)
  if (path.some(b => b.deletedAt !== null)) {
    return yield* new BoardNotFound({ id })
  }
  return { board: path[path.length - 1]!, path }
})

/** A live (existing, non-trashed) card. */
export const requireCard = Effect.fn('boards.requireCard')(function* (id: CardId) {
  const store = yield* CardStore
  const card = yield* store.get(id)
  if (!card || (yield* isTrashed(card))) {
    return yield* new CardNotFound({ id })
  }
  return card
})

/** Every card inside a board's subtree (child cards, column children, nested boards), recursively, trashed ones included. */
export const subtree = Effect.fn('boards.subtree')(function* (root: Card) {
  const store = yield* CardStore
  const out = new Map<CardId, Card>()
  const visit = (card: Card): Effect.Effect<void> =>
    Effect.gen(function* () {
      if (card.type === 'board' || card.type === 'column') {
        const children = card.type === 'board' ? yield* store.listByBoard(card.id) : yield* store.listByColumn(card.id)
        for (const child of children) {
          if (out.has(child.id)) {
            continue
          }
          out.set(child.id, child)
          yield* visit(child)
        }
      }
    })
  yield* visit(root)
  return [...out.values()]
})

/**
 * The nearest board above `boardId` (itself first) that is live: not trashed, nor under a
 * trashed board. Undefined if there is none, or a link is missing.
 */
export const nearestLiveBoard = Effect.fn('boards.nearestLiveBoard')(function* (boardId: CardId) {
  const store = yield* CardStore
  const seen = new Set<CardId>()
  let id: CardId | null = boardId
  while (id !== null && !seen.has(id)) {
    seen.add(id)
    const board: Card | undefined = yield* store.get(id)
    if (!board || board.type !== 'board') {
      return undefined
    }
    if (!(yield* isTrashed(board))) {
      return board
    }
    id = board.boardId
  }
  return undefined
})

/** Levels of boards from `card` down: 1 for a board without boards in it, 0 for a card that holds none. */
export const boardHeight = (card: Card): Effect.Effect<number, never, CardStore> =>
  Effect.gen(function* () {
    const store = yield* CardStore
    if (card.type !== 'board' && card.type !== 'column') {
      return 0
    }
    const children = card.type === 'board' ? yield* store.listByBoard(card.id) : yield* store.listByColumn(card.id)
    let deepest = 0
    for (const child of children) {
      if (child.type === 'board' || child.type === 'column') {
        deepest = Math.max(deepest, yield* boardHeight(child))
      }
    }
    return card.type === 'board' ? deepest + 1 : deepest
  })
