import { describe, expect, it } from 'vitest'
import { createEventBus } from './bus'
import { connectStream } from './stream'

type Message = { text: string }

describe('connectStream', () => {
  const setup = () => {
    const bus = createEventBus<Message>()
    const pushed: unknown[] = []
    let closed = 0
    const disconnect = connectStream<Message>({
      bus,
      topics: ['team:a'],
      revokedTopic: 'membership:w:u',
      forClient: message => message.text === 'mine' ? null : message,
      push: message => pushed.push(message),
      close: () => { closed++ }
    })
    return { bus, pushed, closed: () => closed, disconnect }
  }

  it('pushes what the client may see from its topics', () => {
    const { bus, pushed } = setup()

    bus.publish('team:a', { text: 'hello' })
    bus.publish('team:a', { text: 'mine' })
    bus.publish('team:b', { text: 'elsewhere' })

    expect(pushed).toEqual([{ text: 'hello' }])
  })

  it('closes and stops listening once access is revoked', () => {
    const { bus, pushed, closed } = setup()

    bus.publish('membership:w:u', { text: 'revoked' })
    bus.publish('team:a', { text: 'after' })

    expect(closed()).toBe(1)
    expect(pushed).toEqual([])
    expect(bus.topicCount()).toBe(0)
  })

  it('stops listening when disconnected', () => {
    const { bus, disconnect } = setup()

    disconnect()

    expect(bus.topicCount()).toBe(0)
  })
})
