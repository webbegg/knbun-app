import { describe, expect, it } from 'vitest'
import { Effect, Fiber, Stream } from 'effect'
import { createEventBus } from './bus'
import { Events } from './service'

type Message = Record<string, unknown>

const run = <A>(bus: ReturnType<typeof createEventBus<Message>>, effect: Effect.Effect<A, never, Events>) =>
  Effect.runPromise(Effect.provide(effect, Events.layerFrom(bus)))

describe('Events over the old bus', () => {
  it('delivers an old-side publish to an Effect subscriber', async () => {
    const bus = createEventBus<Message>()
    const received = await run(bus, Effect.gen(function* () {
      const events = yield* Events
      const fiber = yield* Effect.forkChild(Stream.runCollect(Stream.take(events.subscribe(['team:1']), 1)))
      // Let the subscription register before publishing, as a live client would be.
      yield* Effect.yieldNow
      bus.publish('team:1', { kind: 'issue.updated' })
      return yield* Fiber.join(fiber)
    }))
    expect(received).toEqual([{ kind: 'issue.updated' }])
  })

  it('delivers an Effect publish to an old-side subscriber', async () => {
    const bus = createEventBus<Message>()
    const received: Message[] = []
    bus.subscribe(['team:1'], message => received.push(message))
    await run(bus, Effect.gen(function* () {
      yield* (yield* Events).publish('team:1', { kind: 'issue.created' })
    }))
    expect(received).toEqual([{ kind: 'issue.created' }])
  })

  it('unsubscribes when the stream ends', async () => {
    const bus = createEventBus<Message>()
    const count = await run(bus, Effect.gen(function* () {
      const events = yield* Events
      const fiber = yield* Effect.forkChild(Stream.runDrain(events.subscribe(['team:1', 'team:2'])))
      yield* Effect.yieldNow
      expect(yield* events.topicCount).toBe(2)
      yield* Fiber.interrupt(fiber)
      return yield* events.topicCount
    }))
    expect(count).toBe(0)
  })
})
