export type Listener<T> = (event: T) => void

export interface EventBus<T> {
  /** Listens on every topic in `topics` until the returned function is called. */
  subscribe: (topics: readonly string[], listener: Listener<T>) => () => void
  publish: (topic: string, event: T) => void
  topicCount: () => number
}

/**
 * In-process pub/sub by topic. Enough for one server process (SQLite, one Nitro
 * instance); several instances would need a shared broker behind the same interface.
 */
export function createEventBus<T>({ onError }: { onError?: (error: unknown) => void } = {}): EventBus<T> {
  const topics = new Map<string, Set<Listener<T>>>()

  return {
    subscribe(names, listener) {
      for (const name of names) {
        const listeners = topics.get(name) ?? new Set()
        listeners.add(listener)
        topics.set(name, listeners)
      }
      return () => {
        for (const name of names) {
          const listeners = topics.get(name)
          listeners?.delete(listener)
          if (listeners?.size === 0) {
            topics.delete(name)
          }
        }
      }
    },

    publish(name, event) {
      // A copy, so a listener that unsubscribes while being called can't skip another.
      for (const listener of [...topics.get(name) ?? []]) {
        try {
          listener(event)
        } catch (error) {
          onError?.(error)
        }
      }
    },

    topicCount: () => topics.size
  }
}
