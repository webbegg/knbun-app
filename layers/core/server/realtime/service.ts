import { Context, Effect, Layer, Queue, Stream } from 'effect'
import type { Scope } from 'effect'
import { createEventBus } from './bus'
import type { EventBus } from './bus'

type Message = Record<string, unknown>

/** Publish and subscribe on the in-process bus (one per app: SSE streams and every publisher). */
export class Events extends Context.Service<Events, {
  readonly publish: (topic: string, message: Message) => Effect.Effect<void>
  /** Every message published to `topics`, until the stream is interrupted (then it unsubscribes). */
  readonly subscribe: (topics: readonly string[]) => Stream.Stream<Message>
  /**
   * Listens to `topics` from now on (the subscription is live once this returns), queueing
   * every message until the scope closes. For callers that must listen before they check.
   */
  readonly listen: (topics: readonly string[]) => Effect.Effect<Queue.Dequeue<Message>, never, Scope.Scope>
  /** How many topics have listeners, for tests that check nothing leaks. */
  readonly topicCount: Effect.Effect<number>
}>()('knbun/core/Events') {
  /** Over a new bus, the app's. A listener that throws is logged, never the publisher's problem. */
  static layer() {
    return Events.layerFrom(createEventBus<Message>({ onError: error => console.error('[realtime] listener failed', error) }))
  }

  /** Over a given bus, for tests that publish or listen on it directly. */
  static layerFrom(bus: EventBus<Message>) {
    const listen = (topics: readonly string[]) => Effect.flatMap(Queue.unbounded<Message>(), queue => Effect.as(
      Effect.acquireRelease(
        Effect.sync(() => bus.subscribe(topics, (message) => {
          Queue.offerUnsafe(queue, message)
        })),
        unsubscribe => Effect.sync(unsubscribe)
      ),
      queue
    ))
    return Layer.succeed(Events, Events.of({
      publish: (topic, message) => Effect.sync(() => bus.publish(topic, message)),
      subscribe: topics => Stream.unwrap(Effect.map(listen(topics), Stream.fromQueue)),
      listen,
      topicCount: Effect.sync(() => bus.topicCount())
    }))
  }
}
