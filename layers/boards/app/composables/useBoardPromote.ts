import type { InjectionKey } from 'vue'
import type { Card, CardOf } from '#layers/boards/shared/card'
import type { CanvasController } from '#layers/boards/app/engine/controller'
import type { BoardSync } from '#layers/boards/app/utils/sync'
import { canPromote, promoteOps, promoteOutcome, promoteTitle } from '#layers/boards/app/utils/promote'

/** "Promote to document" for the open board's note cards (phase 2 S9, D13). */
export interface BoardPromoter {
  /** Whether the menu offers it for this note now. */
  offered: (card: Card) => boolean
  promote: (card: CardOf<'note'>) => Promise<void>
}

export const BoardPromoteKey: InjectionKey<BoardPromoter> = Symbol('knbun:board-promote')

interface PromoteContext {
  readonly slug: () => string
  /** The board tree's project, null for the workspace; undefined until it is known. */
  readonly projectId: () => string | null | undefined
  readonly sync: BoardSync
  readonly offline: () => boolean
  /** Read so `offered` re-runs whenever the board's state moves on (the sync's own flags aren't reactive). */
  readonly version: () => unknown
  readonly canvas: () => CanvasController | undefined
}

/**
 * Creates the document in the board's project (or the workspace) with the note's Markdown,
 * then replaces the note with a ref to it in one canvas batch, so undo brings the note back.
 * A refused batch keeps the note; the document stays and the toast links to it.
 */
export function useBoardPromote(context: PromoteContext): BoardPromoter {
  const api = useApiClient()
  const toast = useToast()

  const offered = (card: Card) => {
    context.version()
    const c = context.canvas()
    return card.type === 'note' && c !== undefined && context.projectId() !== undefined
      && canPromote({ offline: context.offline(), pending: context.sync.pending, editing: c.editingId.value === card.id })
  }

  const promote = async (card: CardOf<'note'>) => {
    const c = context.canvas()
    if (!c || !offered(card)) {
      toast.add({ title: 'Can\'t promote right now', description: 'Wait until your changes are saved and you\'re online.', color: 'warning', icon: 'i-lucide-cloud-off' })
      return
    }
    const slug = context.slug()
    let documentId: string
    try {
      const doc = await api.docs.create({
        params: { slug },
        payload: { title: promoteTitle(card.content.text), body: card.content.markdown, kind: 'note', projectId: context.projectId() ?? null }
      })
      documentId = doc.id
    } catch (cause) {
      const description = (cause as { data?: { statusMessage?: string } }).data?.statusMessage
      toast.add({ title: 'Couldn\'t create the document', description, color: 'error', icon: 'i-lucide-circle-alert' })
      return
    }
    // The note as the board holds it now: the create may have taken a moment.
    const note = context.sync.cards.find((x): x is CardOf<'note'> => x.id === card.id && x.type === 'note')
    if (!note) {
      toast.add({ title: 'The note is gone', description: 'The document was kept.', color: 'warning', icon: 'i-lucide-file-text', actions: [{ label: 'Open document', to: `/${slug}/doc/${documentId}` }] })
      return
    }
    const { ref, ops } = promoteOps(note, documentId, context.sync.cards)
    c.apply(ops)
    c.select([ref.id])
    await context.sync.flush()
    const outcome = promoteOutcome(context.sync.cards, note.id, ref.id, slug, documentId)
    if (outcome.done) {
      toast.add({ title: 'Promoted to a document', color: 'success', icon: 'i-lucide-file-text', actions: [{ label: 'Open document', to: `/${slug}/doc/${documentId}` }] })
    } else {
      toast.add({ title: 'The note was kept', description: 'The board didn\'t take the change, but the document was created.', color: 'warning', icon: 'i-lucide-file-text', actions: [{ label: 'Open document', to: outcome.documentTo }] })
    }
  }

  return { offered, promote }
}
