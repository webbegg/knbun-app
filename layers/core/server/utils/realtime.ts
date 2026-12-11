import type { H3Event } from 'h3'
import { createEventBus } from '#layers/core/server/realtime/bus'
import type { EventBus } from '#layers/core/server/realtime/bus'
import { connectStream } from '#layers/core/server/realtime/stream'
import { CLIENT_ID_HEADER, isClientId } from '#layers/core/shared/realtime'

type Message = Record<string, unknown>

let bus: EventBus<Message> | undefined

/** The process-wide event bus. Features publish domain changes to topics they define. */
export function useEventBus(): EventBus<Message> {
  bus ??= createEventBus<Message>({ onError: error => console.error('[realtime] listener failed', error) })
  return bus
}

/** The tab that sent the request, if it said so with a well-formed id (header, or `?client=` for EventSource). */
export function requestOrigin(event: H3Event): string | null {
  const value = getRequestHeader(event, CLIENT_ID_HEADER) ?? getQuery(event).client
  return isClientId(value) ? value : null
}

const HEARTBEAT_MS = 25_000

/**
 * Turns the request into a server-sent event stream of every message published
 * to `topics`, until the client goes away or anything is published to `revokedTopic`
 * (the client lost access). `forClient` shapes each message for this connection
 * (or drops it with null). A periodic `ping` event (ignored by EventSource) keeps
 * proxies from closing an idle connection.
 */
export function streamTopics<T extends Message>(event: H3Event, { topics, revokedTopic }: { topics: readonly string[], revokedTopic: string }, forClient: (message: T) => unknown) {
  const stream = createEventStream(event)
  const unsubscribe = connectStream<Message>({
    bus: useEventBus(),
    topics,
    revokedTopic,
    forClient: message => forClient(message as T),
    push: message => stream.push(JSON.stringify(message)).catch(() => {}),
    close: () => { stream.close().catch(() => {}) }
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
