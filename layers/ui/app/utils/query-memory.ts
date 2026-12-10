export const MAX_REMEMBERED_QUERY = 200

type QueryStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

export interface QueryMemory {
  recall: () => string
  remember: (query: string) => void
  forget: () => void
}

/**
 * One remembered search query under `key`. Without a key or a storage it remembers
 * nothing, and a storage that throws (private mode, quota) is treated as empty:
 * losing a query is never worth an error.
 */
export function createQueryMemory(storage: QueryStorage | undefined, key: string | undefined): QueryMemory {
  const attempt = <T>(fallback: T, run: (s: QueryStorage, k: string) => T): T => {
    if (!storage || !key) {
      return fallback
    }
    try {
      return run(storage, key)
    } catch {
      return fallback
    }
  }

  const forget = () => attempt(undefined, (s, k) => s.removeItem(k))

  return {
    recall: () => attempt('', (s, k) => (s.getItem(k) ?? '').slice(0, MAX_REMEMBERED_QUERY)),
    remember(query) {
      if (!query.trim()) {
        forget()
        return
      }
      attempt(undefined, (s, k) => s.setItem(k, query.slice(0, MAX_REMEMBERED_QUERY)))
    },
    forget
  }
}
