/** How long a save waits for the one before it on the same document; a hung request must not block forever. */
export const SAVE_WAIT_MS = 15_000

/**
 * Runs body saves one at a time per document (`key`). A save of newer text waits for the
 * one in flight, so it reads the version that save came back at instead of the stale one
 * (a false 409). It waits at most `waitMs`: after that it is sent anyway, and at worst the
 * server refuses it as a conflict, which the user sees. The same text already in flight
 * for the same document is not sent again.
 */
export function serialSaves(run: (key: string, text: string) => Promise<boolean>, { waitMs = SAVE_WAIT_MS } = {}) {
  const inFlight = new Map<string, { text: string, done: Promise<boolean> }>()
  return (key: string, text: string): Promise<boolean> => {
    const last = inFlight.get(key)
    if (last?.text === text) {
      return last.done
    }
    const before = last ? waitAtMost(last.done.catch(() => false), waitMs) : Promise.resolve()
    const done = before.then(() => run(key, text))
    const mine = { text, done }
    inFlight.set(key, mine)
    void done.catch(() => false).finally(() => {
      if (inFlight.get(key) === mine) {
        inFlight.delete(key)
      }
    })
    return done
  }
}

function waitAtMost(promise: Promise<unknown>, ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms)
    void promise.finally(() => {
      clearTimeout(timer)
      resolve()
    })
  })
}
