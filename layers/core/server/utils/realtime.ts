import type { H3Event } from 'h3'
import { createEventBus } from '#layers/core/server/realtime/bus'
import type { EventBus } from '#layers/core/server/realtime/bus'
import { CLIENT_ID_HEADER, isClientId } from '#layers/core/shared/realtime'

type Message = Record<string, unknown>

let bus: EventBus<Message> | undefined

/** The process-wide event bus. Features publish domain changes to topics they define. */
export function useEventBus(): EventBus<Message> {
  bus ??= createEventBus<Message>({ onError: error => console.error('[realtime] listener failed', error) })
  return bus
}

/** The tab that sent the request, if it said so with a well-formed id. */
export function requestOrigin(event: H3Event): string | null {
  const value = getRequestHeader(event, CLIENT_ID_HEADER)
  return isClientId(value) ? value : null
}

const HEARTBEAT_MS = 25_000

/**
 * Turns the request into a server-sent event stream of every message published
 * to `topics`, until the client goes away. A periodic `ping` event (ignored by
 * EventSource) keeps proxies from closing an idle connection.
 */
export function streamTopics(event: H3Event, topics: readonly string[]) {
  const stream = createEventStream(event)
  const unsubscribe = useEventBus().subscribe(topics, (message) => {
    stream.push(JSON.stringify(message)).catch(() => {})
  })
  const heartbeat = setInterval(() => {
    stream.push({ event: 'ping', data: '' }).catch(() => {})
  }, HEARTBEAT_MS)

  stream.onClosed(() => {
    clearInterval(heartbeat)
    unsubscribe()
  })
  return stream.send()
}
