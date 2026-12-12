import { Context, Effect, Layer, Queue, Stream } from 'effect'
import type { Scope } from 'effect'
import type { EventBus } from './bus'

type Message = Record<string, unknown>

/**
 * Publish and subscribe on the in-process bus. During the migration the live layer wraps
 * the old `useEventBus()` singleton, so old publishers reach Effect subscribers and back.
 */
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
