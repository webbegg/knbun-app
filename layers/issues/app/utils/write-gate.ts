/**
 * Holds back cache refreshes while this tab has writes in flight. A refetch that
 * starts before a write lands can return the old row and wipe the optimistic one,
 * so refreshes queue (one per key) and run once the last write has settled.
 */
export function createWriteGate() {
  let inFlight = 0
  const queued = new Map<string, () => void>()

  function flush() {
    const work = [...queued.values()]
    queued.clear()
    for (const run of work) {
      run()
    }
  }

  return {
    /** Marks a write as started; call the returned function once it settles. */
    begin(): () => void {
      inFlight++
      let ended = false
      return () => {
        if (ended) {
          return
        }
        ended = true
        inFlight--
        if (inFlight === 0) {
          flush()
        }
      }
    },

    whenIdle(key: string, run: () => void) {
      if (inFlight === 0) {
        run()
      } else {
        queued.set(key, run)
      }
    },

    pending: () => inFlight
  }
}
