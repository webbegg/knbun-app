import type { Card } from './card'
import type { CardId } from './ids'
import type { Op } from './ops'
import { byOrder, keyBetween } from './order'

/**
 * Optimistic, validation-free application of ops to a local card map (client side).
 * The server stays authoritative; this only mirrors the intended effect for instant UI.
 * Revs are left untouched (they are confirmed by the server response).
 */
/** Cards removed by local deletes, kept so an undo (`restore`) can bring them back. */
const trashed = new Map<CardId, Card>()

export const applyOpsLocal = (cards: ReadonlyMap<CardId, Card>, ops: ReadonlyArray<Op>, now = Date.now()): Map<CardId, Card> => {
  const next = new Map(cards)
  const appendKey = (columnId: CardId, exclude: CardId) => {
    const siblings = [...next.values()].filter(c => c.columnId === columnId && c.id !== exclude).sort(byOrder)
    return keyBetween(siblings[siblings.length - 1]?.order ?? null, null)
  }
  for (const op of ops) {
    switch (op._tag) {
      case 'create': {
        const order = op.card.columnId !== null ? op.card.order || appendKey(op.card.columnId, op.card.id) : ''
        next.set(op.card.id, { ...op.card, order, rev: 0, createdAt: now, updatedAt: now, deletedAt: null } as Card)
        break
      }
      case 'update': {
        const card = next.get(op.id)
        if (!card) {
          break
        }
        const { content, ...rest } = op.set
        const merged = { ...card, ...rest, updatedAt: now } as Card
        if (content !== undefined) {
          (merged as { content: unknown }).content = card.type === 'note'
            ? { ...card.content, ...(content as object) }
            : content
        }
        next.set(op.id, merged)
        break
      }
      case 'move': {
        const card = next.get(op.id)
        if (!card) {
          break
        }
        const order = op.to.columnId !== null ? (op.to.order ?? appendKey(op.to.columnId, card.id)) : ''
        next.set(op.id, { ...card, boardId: op.to.boardId, columnId: op.to.columnId, order, x: op.to.x ?? card.x, y: op.to.y ?? card.y, updatedAt: now } as Card)
        break
      }
      case 'restore': {
        const card = trashed.get(op.id)
        if (card) {
          next.set(op.id, { ...card, deletedAt: null, updatedAt: now } as Card)
        }
        break
      }
      case 'delete': {
        const card = next.get(op.id)
        if (card) {
          trashed.set(op.id, card)
        }
        next.delete(op.id)
        for (const c of [...next.values()]) {
          if (c.columnId === op.id) {
            next.delete(c.id)
          }
        }
        break
      }
    }
  }
  return next
}
