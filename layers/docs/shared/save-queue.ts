/**
 * Runs body saves one at a time. A save of newer text waits for the one in flight, so it
 * reads the version that save came back at instead of the stale one (a false 409). The
 * same text already in flight for the same document is not sent again.
 */
export function serialSaves(run: (key: string, text: string) => Promise<boolean>) {
  let last: { key: string, text: string, done: Promise<boolean> } | null = null
  return (key: string, text: string): Promise<boolean> => {
    if (last && last.key === key && last.text === text) {
      return last.done
    }
    const before = last?.done.catch(() => false) ?? Promise.resolve(true)
    const done = before.then(() => run(key, text))
    const mine = { key, text, done }
    last = mine
    void done.catch(() => false).finally(() => {
      if (last === mine) {
        last = null
      }
    })
    return done
  }
}
