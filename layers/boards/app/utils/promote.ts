import type { Card, CardOf, NewCard } from '#layers/boards/shared/card'
import { DEFAULT_SIZE, newCard } from '#layers/boards/shared/defaults'
import type { CardId } from '#layers/boards/shared/ids'
import type { Op } from '#layers/boards/shared/ops'
import { DOC_TITLE_MAX } from '#layers/docs/shared/domain'

/** "Promote to document" (phase 2 S9, D13): the pure half; BoardScreen does the requests. */

const UNTITLED = 'Untitled note'

/** The document's title: the note's first non-empty line, cut to the docs limit. */
export function promoteTitle(text: string): string {
  const first = text.split('\n').map(line => line.trim()).find(Boolean)
  return first ? first.slice(0, DOC_TITLE_MAX) : UNTITLED
}

/** Offered only online, with nothing of the board waiting to be saved and the note not open in its editor. */
export const canPromote = (state: { offline: boolean, pending: boolean, editing: boolean }) =>
  !state.offline && !state.pending && !state.editing

/**
 * One batch replacing the note with a ref to the document: the ref takes the note's place
 * (column and order key, or position, width and layer, and its color), the note's lines move
 * onto the ref, and the note is trashed at its confirmed rev. Undo brings the note back.
 */
export function promoteOps(note: CardOf<'note'>, documentId: string, cards: ReadonlyArray<Card>): { ref: NewCard, ops: Op[] } {
  const ref: NewCard = {
    // A note always sits on a board; only top-level boards have none.
    ...newCard('ref', { boardId: note.boardId as CardId, columnId: note.columnId, order: note.order, z: note.z, content: { kind: 'doc', targetId: documentId } }),
    x: note.x,
    y: note.y,
    w: note.w,
    h: DEFAULT_SIZE.ref.h,
    color: note.color
  }
  const lineMoves: Op[] = []
  for (const card of cards) {
    if (card.type !== 'line') continue
    const from = card.content.from._tag === 'card' && card.content.from.id === note.id
    const to = card.content.to._tag === 'card' && card.content.to.id === note.id
    if (!from && !to) continue
    const content = {
      ...card.content,
      ...from ? { from: { _tag: 'card' as const, id: ref.id } } : {},
      ...to ? { to: { _tag: 'card' as const, id: ref.id } } : {}
    }
    lineMoves.push({ _tag: 'update', id: card.id, rev: card.rev, set: { content } })
  }
  return { ref, ops: [{ _tag: 'create', card: ref }, ...lineMoves, { _tag: 'delete', id: note.id, rev: note.rev }] }
}

export type PromoteOutcome = { done: true } | { done: false, noteKept: true, documentTo: string }

/** After the batch was flushed: done when the ref stands, else refused (the document is kept). */
export function promoteOutcome(cards: ReadonlyArray<Card>, noteId: CardId, refId: CardId, slug: string, documentId: string): PromoteOutcome {
  const ids = new Set(cards.map(c => c.id))
  if (ids.has(refId) && !ids.has(noteId)) {
    return { done: true }
  }
  return { done: false, noteKept: true, documentTo: `/${slug}/doc/${documentId}` }
}
