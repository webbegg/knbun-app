import { Context, Effect, Layer, Queue, Stream } from 'effect'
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
  /** How many topics have listeners, for tests that check nothing leaks. */
  readonly topicCount: Effect.Effect<number>
}>()('knbun/core/Events') {
  static layerFrom(bus: EventBus<Message>) {
    return Layer.succeed(Events, Events.of({
      publish: (topic, message) => Effect.sync(() => bus.publish(topic, message)),
      subscribe: topics => Stream.callback<Message>(queue => Effect.acquireRelease(
        Effect.sync(() => bus.subscribe(topics, (message) => {
          Queue.offerUnsafe(queue, message)
        })),
        unsubscribe => Effect.sync(unsubscribe)
      )),
      topicCount: Effect.sync(() => bus.topicCount())
    }))
  }
}
