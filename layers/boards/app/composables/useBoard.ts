import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import type { Card } from '#layers/boards/shared/card'
import type { CardId } from '#layers/boards/shared/ids'
import type { Op } from '#layers/boards/shared/ops'
import { BoardSync, type SyncHooks, type SyncState, type SyncTransport } from '#layers/boards/app/utils/sync'
import { failureOf, isTransient } from '#layers/boards/app/utils/sync-errors'
import { boardKeys } from '#layers/boards/app/composables/useBoards'
import { acquireSync, isSyncOffline, markSyncOffline, onSyncOfflineChange, registerSync, releaseSync, retryAllSyncs } from '#layers/boards/app/utils/sync-registry'

/** Why a dropped batch was refused, in words for people (never transport or decode text). */
const dropText = (error: unknown) => {
  const { status, reason } = failureOf(error)
  if (status === 409 && reason === 'revision_conflict') return 'Someone else changed these cards first.'
  if (status === 404) return 'The board or a card is gone.'
  return (error as { data?: { statusMessage?: string } } | null)?.data?.statusMessage ?? 'The server rejected the change.'
}

/** The sync transport over knbun's typed api client, bound to one workspace. */
export const boardTransport = (slug: string): SyncTransport => {
  const api = useApiClient()
  return {
    getBoard: boardId => api.boards.get({ params: { slug, boardId } }),
    applyOps: (ops, batchId) => api.boards.applyOps({ params: { slug }, payload: { ops, ...batchId ? { batchId } : {} } })
  }
}

/** Loads a board and keeps it in sync with optimistic ops (batched, retried, conflict-safe). */
export const useBoard = (boardId: CardId) => {
  const { slug } = useCurrentWorkspace()
  const toast = useToast()
  const state = shallowRef<SyncState>({ board: null, path: [], cards: new Map() })
  const status = ref<'loading' | 'ready' | 'missing' | 'error'>('loading')
  const offline = ref(isSyncOffline())
  const hooks: SyncHooks = {
    onChange: (s) => {
      state.value = s
    },
    onOffline: (o) => {
      markSyncOffline(sync, o)
    },
    onConflictCopy: (ids) => {
      toast.add({
        title: 'Edited somewhere else too',
        description: ids.length === 1 ? 'Your version was kept as a copy next to the card.' : `Your versions were kept as ${ids.length} copies next to the cards.`,
        color: 'info',
        icon: 'i-lucide-copy'
      })
    },
    onDrop: (ops: ReadonlyArray<Op>, error: unknown) => {
      toast.add({
        title: ops.length === 1 ? 'A change was not saved' : `${ops.length} changes were not saved`,
        description: dropText(error),
        color: 'warning',
        icon: 'i-lucide-cloud-off'
      })
    }
  }
  // Reuse a sync this board left behind with unsaved changes.
  const sync = acquireSync(boardId, () => new BoardSync(boardTransport(slug.value), boardId, hooks, 150))
  sync.setHooks(hooks)
  state.value = sync.snapshot

  const cards = computed<ReadonlyArray<Card>>(() => [...state.value.cards.values()].filter(c => c.boardId === boardId))
  const flush = () => void sync.flush()
  const onHide = () => {
    if (document.visibilityState === 'hidden') flush()
  }

  /** Loads (or reloads after a failure) the board. Unreachable is not missing. */
  const load = async () => {
    status.value = 'loading'
    try {
      await sync.load()
      status.value = 'ready'
    } catch (error) {
      // Offline but this sync already holds the board (we came back to it): show what we have.
      if (isTransient(error) && sync.snapshot.board?.id === boardId) status.value = 'ready'
      else status.value = isTransient(error) ? 'error' : 'missing'
    }
  }

  /** A live refresh (another tab's change, a resync, a workspace change): reload in place, no spinner. */
  const reload = async () => {
    if (status.value !== 'ready') return 0
    try {
      await sync.load()
    } catch (error) {
      if (!isTransient(error)) status.value = 'missing'
    }
    return Date.now()
  }
  // Invalidating this key (boards live handler, workspace data) runs `reload` while the board is open.
  useQuery({ key: () => boardKeys.view(slug.value, boardId), query: reload, refetchOnWindowFocus: false })

  let stopOffline: (() => void) | null = null
  onMounted(() => {
    // The unload warning and the offline badge live in the registry, so they outlast navigation.
    registerSync(sync)
    stopOffline = onSyncOfflineChange(() => {
      offline.value = isSyncOffline()
    })
    offline.value = isSyncOffline()
    document.addEventListener('visibilitychange', onHide)
    void load()
  })
  onBeforeUnmount(() => {
    stopOffline?.()
    document.removeEventListener('visibilitychange', onHide)
    releaseSync(sync)
  })

  return {
    sync,
    state,
    status,
    /** Some board's changes can't reach the server; they're kept and retried. */
    offline,
    load,
    retry: retryAllSyncs,
    cards,
    board: computed(() => state.value.board),
    path: computed(() => state.value.path),
    model: { boardId, cards, apply: (ops: ReadonlyArray<Op>) => sync.apply(ops) }
  }
}
