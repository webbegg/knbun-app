import type { InjectionKey } from 'vue'
import type { Card, CardOf } from '#layers/boards/shared/card'
import type { CanvasController } from '#layers/boards/app/engine/controller'
import type { BoardSync } from '#layers/boards/app/utils/sync'
import { canPromote, runPromote } from '#layers/boards/app/utils/promote'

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

/** Wires runPromote (utils/promote.ts) to the docs API, the canvas and the sync, and says how it went. */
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
    const slug = context.slug()
    const result = await runPromote({
      slug,
      projectId: context.projectId() ?? null,
      offered: () => c !== undefined && offered(card),
      createDoc: payload => api.docs.create({ params: { slug }, payload }),
      cards: () => context.sync.cards,
      apply: ops => c?.apply(ops),
      flush: () => context.sync.flush(),
      pending: () => context.sync.pending
    }, card)
    const open = (to: string) => [{ label: 'Open document', to }]
    switch (result.kind) {
      case 'notOffered':
        toast.add({ title: 'Can\'t promote right now', description: 'Wait until your changes are saved and you\'re online.', color: 'warning', icon: 'i-lucide-cloud-off' })
        break
      case 'createFailed':
        toast.add({ title: 'Couldn\'t create the document', description: result.message, color: 'error', icon: 'i-lucide-circle-alert' })
        break
      case 'noteGone':
        toast.add({ title: 'The note is gone', description: 'The document was kept.', color: 'warning', icon: 'i-lucide-file-text', actions: open(result.documentTo) })
        break
      case 'done':
        c?.select([result.refId])
        toast.add({ title: 'Promoted to a document', color: 'success', icon: 'i-lucide-file-text', actions: open(result.documentTo) })
        break
      case 'waiting':
        c?.select([result.refId])
        toast.add({ title: 'Document created', description: 'The board will be saved when the server is reachable.', color: 'info', icon: 'i-lucide-cloud-off', actions: open(result.documentTo) })
        break
      case 'noteKept':
        toast.add({ title: 'The note was kept', description: 'The board didn\'t take the change, but the document was created.', color: 'warning', icon: 'i-lucide-file-text', actions: open(result.documentTo) })
        break
    }
  }

  return { offered, promote }
}
