import type { Card, NewCard } from '#layers/boards/shared/card'
import { newCard } from '#layers/boards/shared/defaults'
import type { CardId } from '#layers/boards/shared/ids'
import type { Op } from '#layers/boards/shared/ops'

/** JSON with sorted keys (the server may return keys in another order). */
const canonical = (value: unknown): string =>
  JSON.stringify(value, (_k, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b))) : v)

/** Card types whose content is the user's writing: a conflicting edit becomes a copy (U2). */
const COPY_ON_CONFLICT = new Set(['note', 'todo'])

export interface ConflictOutcome {
  /** Create ops for copies holding the user's version. */
  readonly copies: ReadonlyArray<Op>
  /** Cards whose dropped content edit isn't lost: it lives on in a copy or equals the server's. */
  readonly kept: ReadonlySet<CardId>
}

/**
 * U2: for dropped content edits on notes/to-dos, a copy holding the user's version (placed
 * just below-right of the card, or of its column) when their writing differs from the
 * server's. Notes compare the doc (markdown/text are derived on the server); to-dos compare
 * the title and item texts, so a lost checkbox toggle is reported, not copied.
 */
export const conflictCopies = (dropped: ReadonlyArray<Op>, server: ReadonlyMap<CardId, Card>): ConflictOutcome => {
  const last = new Map<CardId, unknown>()
  for (const op of dropped) {
    if (op._tag === 'update' && op.set.content !== undefined) {
      last.set(op.id, op.set.content)
    }
  }
  const copies: Array<Op> = []
  const kept = new Set<CardId>()
  for (const [id, raw] of last) {
    const card = server.get(id)
    if (!card || !COPY_ON_CONFLICT.has(card.type) || card.boardId === null) {
      continue
    }
    // note edits carry only `doc`: complete them like applyOpsLocal does
    const content = card.type === 'note' ? { ...card.content, ...(raw as object) } : raw
    const full = (c: unknown) => canonical(card.type === 'note' ? (c as { doc?: unknown } | null)?.doc : c)
    if (full(card.content) === full(content)) {
      kept.add(id)
      continue
    }
    const writing = (c: unknown) => {
      if (card.type === 'note') {
        return full(c)
      }
      const t = c as { title?: string, items?: ReadonlyArray<{ text?: string }> } | null
      return canonical({ title: t?.title, items: t?.items?.map(i => i.text) })
    }
    if (writing(card.content) === writing(content)) {
      continue
    }
    const anchor = (card.columnId && server.get(card.columnId)) || card
    const offset = anchor === card ? 24 : anchor.w + 24
    copies.push({
      _tag: 'create',
      card: { ...newCard(card.type, { boardId: card.boardId }), x: anchor.x + offset, y: anchor.y + 24, w: card.w, h: card.h, z: card.z + 1, content } as NewCard
    })
    kept.add(id)
  }
  return { copies, kept }
}
