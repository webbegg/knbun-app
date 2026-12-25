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

export type PromoteOutcome
  = | { done: true }
    | { done: false, waiting: true, documentTo: string }
    | { done: false, noteKept: true, documentTo: string }

const docPath = (slug: string, documentId: string) => `/${slug}/doc/${documentId}`

/**
 * After the batch was flushed: refused when the sync put the note back (a refusal resets the
 * board to the server's view, whatever else waits; the document is kept), waiting while changes
 * are still queued (a flush returns once a send fails transiently, and the ref is only
 * optimistic then), else done.
 */
export function promoteOutcome(cards: ReadonlyArray<Card>, noteId: CardId, refId: CardId, slug: string, documentId: string, pending: boolean): PromoteOutcome {
  const ids = new Set(cards.map(c => c.id))
  if (!ids.has(refId) || ids.has(noteId)) {
    return { done: false, noteKept: true, documentTo: docPath(slug, documentId) }
  }
  if (pending) {
    return { done: false, waiting: true, documentTo: docPath(slug, documentId) }
  }
  return { done: true }
}

/** What runPromote needs from the board screen: the docs API, the canvas and the sync. */
export interface PromotePorts {
  readonly slug: string
  /** The board tree's project, null for the workspace. */
  readonly projectId: string | null
  readonly offered: () => boolean
  readonly createDoc: (input: { title: string, body: string, kind: 'note', projectId: string | null }) => Promise<{ id: string }>
  /** The board's cards now. */
  readonly cards: () => ReadonlyArray<Card>
  /** Applies on the canvas, as one undo step. */
  readonly apply: (ops: ReadonlyArray<Op>) => void
  readonly flush: () => Promise<void>
  /** The sync still holds unsent or unconfirmed changes. */
  readonly pending: () => boolean
}

export type PromoteResult
  = | { kind: 'notOffered' }
    | { kind: 'createFailed', message: string | undefined }
    | { kind: 'noteGone', documentTo: string }
    | { kind: 'done' | 'waiting' | 'noteKept', documentTo: string, refId: CardId }

/** Promote's steps (D13): the document first, then one batch replacing the note, then the outcome. */
export async function runPromote(ports: PromotePorts, card: CardOf<'note'>): Promise<PromoteResult> {
  if (!ports.offered()) {
    return { kind: 'notOffered' }
  }
  let documentId: string
  try {
    documentId = (await ports.createDoc({ title: promoteTitle(card.content.text), body: card.content.markdown, kind: 'note', projectId: ports.projectId })).id
  } catch (cause) {
    return { kind: 'createFailed', message: (cause as { data?: { statusMessage?: string } } | null)?.data?.statusMessage }
  }
  const documentTo = docPath(ports.slug, documentId)
  // The note as the board holds it now: the create may have taken a moment.
  const note = ports.cards().find((c): c is CardOf<'note'> => c.id === card.id && c.type === 'note')
  if (!note) {
    return { kind: 'noteGone', documentTo }
  }
  const { ref, ops } = promoteOps(note, documentId, ports.cards())
  ports.apply(ops)
  await ports.flush()
  const outcome = promoteOutcome(ports.cards(), note.id, ref.id, ports.slug, documentId, ports.pending())
  const kind = outcome.done ? 'done' : 'waiting' in outcome ? 'waiting' : 'noteKept'
  return { kind, documentTo, refId: ref.id }
}
