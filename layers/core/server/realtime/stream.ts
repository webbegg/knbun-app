import type { EventBus } from './bus'

export interface StreamWiring<T> {
  bus: EventBus<T>
  topics: readonly string[]
  /** A message here means the client lost access: close instead of forwarding anything more. */
  revokedTopic: string
  /** Shapes a message for this client, or drops it with null. */
  forClient: (message: T) => unknown
  push: (message: unknown) => void
  close: () => void
}

/** Connects one client's stream to the bus. Returns the function that disconnects it. */
export function connectStream<T>({ bus, topics, revokedTopic, forClient, push, close }: StreamWiring<T>): () => void {
  const unsubscribe = bus.subscribe(topics, (message) => {
    const outgoing = forClient(message)
    if (outgoing !== null) {
      push(outgoing)
    }
  })
  const unsubscribeRevoked = bus.subscribe([revokedTopic], () => {
    disconnect()
    close()
  })
  function disconnect() {
    unsubscribe()
    unsubscribeRevoked()
  }
  return disconnect
}
