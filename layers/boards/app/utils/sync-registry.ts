import type { BoardSync } from './sync'

/**
 * Board syncs that still matter: the mounted board's, and any left behind by navigation
 * that still has unsaved changes (it keeps retrying in the background). One place for
 * "is anything unsaved / offline" so the warning and the badge survive navigation.
 */
const live = new Set<BoardSync>()
/** Mounted board screens per sync (a reused sync is released only by its last user). */
const users = new Map<BoardSync, number>()
const offline = new Set<BoardSync>()
const listeners = new Set<() => void>()
let unloadInstalled = false

/**
 * Plain TS so it is unit-testable (the layer cannot import `vue` under Vitest): the UI mirrors
 * `isSyncOffline()` into a ref by subscribing, and calls the returned function to stop.
 */
export const onSyncOfflineChange = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

const setOffline = (sync: BoardSync, value: boolean) => {
  if (offline.has(sync) === value) {
    return
  }
  if (value) {
    offline.add(sync)
  } else {
    offline.delete(sync)
  }
  for (const listener of listeners) {
    listener()
  }
}

const onUnload = (e: BeforeUnloadEvent) => {
  for (const sync of live) {
    void sync.flush()
  }
  if (anySyncPending()) {
    e.preventDefault()
    e.returnValue = '' // older browsers need it set to show the prompt
  }
}

export const anySyncPending = () => [...live].some(s => s.pending)

/** The boards this tab holds a sync for, with the ids in their breadcrumb (for live refreshes). */
export const openBoardSyncs = () => [...live].map(s => ({ boardId: s.boardId, path: s.snapshot.path.map(b => b.id) }))

/**
 * The sync for a board: one left behind with unsaved changes is reused (its changes stay
 * on screen and keep their place in line; a second sync would load stale server state
 * and later conflict with our own save).
 */
export const acquireSync = (boardId: string, create: () => BoardSync): BoardSync => {
  for (const sync of live) {
    if (sync.boardId === boardId && sync.pending) {
      return sync
    }
  }
  return create()
}

/** True while any board's changes can't reach the server. */
export const isSyncOffline = () => offline.size > 0

export const markSyncOffline = setOffline

export const registerSync = (sync: BoardSync) => {
  live.add(sync)
  users.set(sync, (users.get(sync) ?? 0) + 1)
  if (!unloadInstalled && typeof window !== 'undefined') {
    window.addEventListener('beforeunload', onUnload)
    unloadInstalled = true
  }
}

/** The board unmounted: forget its sync once nothing of it is left to save. */
export const releaseSync = (sync: BoardSync) => {
  users.set(sync, (users.get(sync) ?? 1) - 1)
  void sync.flush()
  void sync.whenIdle().then(() => {
    if ((users.get(sync) ?? 0) > 0) {
      return // reused by a board screen meanwhile
    }
    users.delete(sync)
    live.delete(sync)
    setOffline(sync, false)
  })
}

/** Retry every board's unsaved changes now. */
export const retryAllSyncs = () => {
  for (const sync of live) {
    void sync.flush()
  }
}
