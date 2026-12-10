import { describe, expect, it, vi } from 'vitest'
import { createEventBus } from './bus'

describe('createEventBus', () => {
  it('delivers an event to every subscriber of its topic, and only to them', () => {
    const bus = createEventBus<string>()
    const a = vi.fn()
    const b = vi.fn()
    const other = vi.fn()
    bus.subscribe(['team:1'], a)
    bus.subscribe(['team:1', 'team:2'], b)
    bus.subscribe(['team:3'], other)

    bus.publish('team:1', 'hello')

    expect(a).toHaveBeenCalledWith('hello')
    expect(b).toHaveBeenCalledWith('hello')
    expect(other).not.toHaveBeenCalled()
  })

  it('stops delivering after unsubscribe and forgets empty topics', () => {
    const bus = createEventBus<string>()
    const listener = vi.fn()
    const unsubscribe = bus.subscribe(['team:1', 'team:2'], listener)

    unsubscribe()
    unsubscribe()
    bus.publish('team:1', 'late')

    expect(listener).not.toHaveBeenCalled()
    expect(bus.topicCount()).toBe(0)
  })

  it('keeps delivering to the others when one listener throws', () => {
    const bus = createEventBus<string>()
    const onError = vi.fn()
    const errorBus = createEventBus<string>({ onError })
    const ok = vi.fn()
    errorBus.subscribe(['t'], () => {
      throw new Error('broken socket')
    })
    errorBus.subscribe(['t'], ok)

    errorBus.publish('t', 'x')

    expect(ok).toHaveBeenCalledWith('x')
    expect(onError).toHaveBeenCalledOnce()
    expect(() => bus.publish('nobody', 'x')).not.toThrow()
  })
})
