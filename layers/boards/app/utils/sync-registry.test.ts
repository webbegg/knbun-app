import { describe, expect, it } from 'vitest'
import { makeCardId } from '#layers/boards/shared/ids'
import type { BoardSync } from './sync'
import { acquireSync, anySyncPending, isSyncOffline, markSyncOffline, onSyncOfflineChange, registerSync, releaseSync, retryAllSyncs } from './sync-registry'

/** The registry only reads `boardId`, `pending`, `flush` and `whenIdle`. */
const fakeSync = (boardId = makeCardId()) => {
  const sync = {
    boardId,
    pending: true,
    flushes: 0,
    flush() {
      this.flushes++
      return Promise.resolve()
    },
    whenIdle: () => Promise.resolve()
  }
  return sync as typeof sync & BoardSync
}

describe('sync registry', () => {
  it('reuses a registered sync that still has unsaved changes, and only then', () => {
    const left = fakeSync()
    registerSync(left)
    expect(anySyncPending()).toBe(true)
    expect(acquireSync(left.boardId, () => fakeSync(left.boardId))).toBe(left)
    left.pending = false
    const fresh = fakeSync(left.boardId)
    expect(acquireSync(left.boardId, () => fresh)).toBe(fresh)
    expect(anySyncPending()).toBe(false)
  })

  it('releasing the last user flushes and forgets an idle sync', async () => {
    const sync = fakeSync()
    registerSync(sync)
    registerSync(sync)
    releaseSync(sync)
    await Promise.resolve()
    await Promise.resolve()
    sync.pending = true
    expect(acquireSync(sync.boardId, () => fakeSync())).toBe(sync) // still held by the other user
    releaseSync(sync)
    await Promise.resolve()
    await Promise.resolve()
    sync.pending = true
    const other = fakeSync(sync.boardId)
    expect(acquireSync(sync.boardId, () => other)).toBe(other)
    expect(sync.flushes).toBe(2)
  })

  it('tracks which syncs are offline, and retries all of them', () => {
    const sync = fakeSync()
    registerSync(sync)
    let changes = 0
    const stop = onSyncOfflineChange(() => changes++)
    markSyncOffline(sync, true)
    markSyncOffline(sync, true)
    expect(isSyncOffline()).toBe(true)
    retryAllSyncs()
    expect(sync.flushes).toBe(1)
    markSyncOffline(sync, false)
    expect(isSyncOffline()).toBe(false)
    stop()
    markSyncOffline(sync, true)
    markSyncOffline(sync, false)
    expect(changes).toBe(2)
  })
})
