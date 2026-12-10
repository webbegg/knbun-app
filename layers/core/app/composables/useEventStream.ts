import type { MaybeRefOrGetter } from 'vue'

export interface EventStreamHandlers {
  onMessage: (data: string) => void
  /** The stream came back after a gap: events may have been missed, so refetch. */
  onResync: () => void
}

const RETRY_MIN_MS = 2_000
const RETRY_MAX_MS = 60_000

/**
 * Follows a server-sent event stream while `url` is set and the caller's scope is alive.
 * EventSource retries network drops by itself; a refused connection (e.g. the server
 * restarting) closes it for good, so that case reopens with backoff.
 */
export function useEventStream(url: MaybeRefOrGetter<string | null>, { onMessage, onResync }: EventStreamHandlers) {
  let source: EventSource | undefined
  let retryTimer: ReturnType<typeof setTimeout> | undefined
  let retryDelay = RETRY_MIN_MS
  let hadConnection = false

  function close() {
    clearTimeout(retryTimer)
    source?.close()
    source = undefined
  }

  function open(target: string) {
    close()
    const current = new EventSource(target)
    source = current
    current.onopen = () => {
      retryDelay = RETRY_MIN_MS
      if (hadConnection) {
        onResync()
      }
      hadConnection = true
    }
    current.onmessage = message => onMessage(String(message.data))
    current.onerror = () => {
      if (current.readyState === EventSource.CLOSED && source === current) {
        retryTimer = setTimeout(() => open(target), retryDelay)
        retryDelay = Math.min(retryDelay * 2, RETRY_MAX_MS)
      }
    }
  }

  watch(() => toValue(url), (target) => {
    hadConnection = false
    retryDelay = RETRY_MIN_MS
    if (target) {
      open(target)
    } else {
      close()
    }
  }, { immediate: true })

  onScopeDispose(close)
}
