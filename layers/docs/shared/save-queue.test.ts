import { describe, expect, it } from 'vitest'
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
