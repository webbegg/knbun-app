import { describe, expect, it } from 'vitest'
import { Effect, Fiber, Stream } from 'effect'
import { TestClock } from 'effect/testing'
import { createEventBus } from './bus'
import { Events } from './service'
import { topicEvents } from './sse'

const subscription = { topics: ['team:a'], revokedTopic: 'membership:w:u' }
const data = (message: unknown) => `data: ${JSON.stringify(message)}\n\n`
const ping = 'event: ping\ndata: \n\n'

/**
 * Runs topicEvents on a fresh bus. `whileOpen` publishes once the stream listens; the result
 * is what the client received and how many topics still have listeners afterwards.
 */
function run({ stillAllowed = Effect.succeed(true), whileOpen, forClient = (m: Record<string, unknown>) => m }: {
  stillAllowed?: Effect.Effect<boolean>
  whileOpen?: (bus: ReturnType<typeof createEventBus<Record<string, unknown>>>) => Effect.Effect<void>
  forClient?: (message: Record<string, unknown>) => unknown
} = {}) {
  const bus = createEventBus<Record<string, unknown>>()
  return Effect.runPromise(Effect.gen(function* () {
    const events = yield* Events
    const received: string[] = []
    const fiber = yield* topicEvents(events, subscription, forClient, stillAllowed).pipe(
      Stream.runForEach(chunk => Effect.sync(() => received.push(chunk))),
      Effect.forkChild
    )
    yield* TestClock.adjust(0)
    yield* whileOpen?.(bus) ?? Effect.void
    yield* TestClock.adjust(0)
    const ended = fiber.pollUnsafe() !== undefined
    yield* Fiber.interrupt(fiber)
    return { received, ended, topicsLeft: bus.topicCount() }
  }).pipe(Effect.provide(Events.layerFrom(bus)), Effect.provide(TestClock.layer())))
}

describe('topicEvents', () => {
  it('sends only its topics, shaped by forClient (null drops a message)', async () => {
    const { received } = await run({
      forClient: m => m.text === 'mine' ? null : m,
      whileOpen: bus => Effect.sync(() => {
        bus.publish('team:a', { text: 'hello' })
        bus.publish('team:a', { text: 'mine' })
        bus.publish('team:b', { text: 'elsewhere' })
      })
    })
    expect(received).toEqual([data({ text: 'hello' })])
  })

  it('ends once access is revoked, and lets go of the bus', async () => {
    const { received, ended, topicsLeft } = await run({
      whileOpen: bus => Effect.sync(() => {
        bus.publish('membership:w:u', {})
        bus.publish('team:a', { text: 'too late' })
      })
    })
    expect(ended).toBe(true)
    expect(received).toEqual([])
    expect(topicsLeft).toBe(0)
  })

  // A revoke between the caller's access check and the stream listening has no listener:
  // the check once listening catches it.
  it('ends at once if access was lost before it listened', async () => {
    const { received, ended, topicsLeft } = await run({
      stillAllowed: Effect.succeed(false),
      whileOpen: bus => Effect.sync(() => bus.publish('team:a', { text: 'not for you' }))
    })
    expect(ended).toBe(true)
    expect(received).toEqual([])
    expect(topicsLeft).toBe(0)
  })

  it('checks access again only after it listens', async () => {
    const bus = createEventBus<Record<string, unknown>>()
    let listeningAtCheck = -1
    await Effect.runPromise(Effect.gen(function* () {
      const events = yield* Events
      yield* topicEvents(events, subscription, m => m, Effect.sync(() => {
        listeningAtCheck = bus.topicCount()
        return false
      })).pipe(Stream.runDrain)
    }).pipe(Effect.provide(Events.layerFrom(bus))))
    expect(listeningAtCheck).toBe(2)
  })

  it('sends a ping every 25 seconds, not before', async () => {
    const pings = await Effect.runPromise(Effect.gen(function* () {
      const events = yield* Events
      const received: string[] = []
      const fiber = yield* topicEvents(events, subscription, m => m, Effect.succeed(true)).pipe(
        Stream.runForEach(chunk => Effect.sync(() => received.push(chunk))),
        Effect.forkChild
      )
      yield* TestClock.adjust('24 seconds')
      const early = received.length
      yield* TestClock.adjust('1 second')
      const atFirst = received.length
      yield* TestClock.adjust('50 seconds')
      yield* Fiber.interrupt(fiber)
      return { early, atFirst, received }
    }).pipe(Effect.provide(Events.layerFrom(createEventBus())), Effect.provide(TestClock.layer())))

    expect(pings.early).toBe(0)
    expect(pings.atFirst).toBe(1)
    expect(pings.received).toEqual([ping, ping, ping])
  })
})
