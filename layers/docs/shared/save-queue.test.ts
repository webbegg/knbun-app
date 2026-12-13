import { afterEach, describe, expect, it, vi } from 'vitest'
import { serialSaves } from './save-queue'

function deferred() {
  let resolve!: (saved: boolean) => void
  const promise = new Promise<boolean>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

describe('serialSaves', () => {
  it('starts a save of newer text only after the one in flight is done', async () => {
    const first = deferred()
    const calls: string[] = []
    const save = serialSaves(async (_key, text) => {
      calls.push(text)
      return text === 'a' ? first.promise : true
    })

    const one = save('d', 'a')
    const two = save('d', 'ab')
    await Promise.resolve()
    expect(calls).toEqual(['a'])

    first.resolve(true)
    expect(await one).toBe(true)
    expect(await two).toBe(true)
    expect(calls).toEqual(['a', 'ab'])
  })

  it('does not send the same text twice while it is in flight', async () => {
    const first = deferred()
    let calls = 0
    const save = serialSaves(() => {
      calls++
      return first.promise
    })

    const one = save('d', 'a')
    const two = save('d', 'a')
    first.resolve(true)

    expect(await one).toBe(true)
    expect(await two).toBe(true)
    expect(calls).toBe(1)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('does not hold one document\'s save behind another\'s', async () => {
    const first = deferred()
    const calls: string[] = []
    const save = serialSaves(async (key) => {
      calls.push(key)
      return key === 'a' ? first.promise : true
    })

    void save('a', 'text')
    expect(await save('b', 'text')).toBe(true)
    expect(calls).toEqual(['a', 'b'])
    first.resolve(true)
  })

  it('stops waiting for a save that never ends, and sends the next one anyway', async () => {
    vi.useFakeTimers()
    const calls: string[] = []
    const save = serialSaves(async (_key, text) => {
      calls.push(text)
      return text === 'a' ? new Promise<boolean>(() => {}) : true
    }, { waitMs: 1000 })

    void save('d', 'a')
    const two = save('d', 'ab')
    await vi.advanceTimersByTimeAsync(999)
    expect(calls).toEqual(['a'])
    await vi.advanceTimersByTimeAsync(1)

    expect(await two).toBe(true)
    expect(calls).toEqual(['a', 'ab'])
  })

  it('still runs the next save when the one before it failed', async () => {
    const save = serialSaves(async (_key, text) => {
      if (text === 'a') {
        throw new Error('network')
      }
      return true
    })

    await expect(save('d', 'a')).rejects.toThrow('network')
    expect(await save('d', 'ab')).toBe(true)
  })
})
