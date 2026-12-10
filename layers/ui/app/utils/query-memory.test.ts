import { describe, expect, it } from 'vitest'
import { createQueryMemory, MAX_REMEMBERED_QUERY } from './query-memory'

function fakeStorage() {
  const data = new Map<string, string>()
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value) },
    removeItem: (key: string) => { data.delete(key) }
  }
}

describe('createQueryMemory', () => {
  it('recalls the last remembered query for its key', () => {
    const storage = fakeStorage()
    createQueryMemory(storage, 'palette:acme').remember('assign to')

    expect(createQueryMemory(storage, 'palette:acme').recall()).toBe('assign to')
  })

  it('keeps one query per key', () => {
    const storage = fakeStorage()
    createQueryMemory(storage, 'palette:acme').remember('theme')
    createQueryMemory(storage, 'palette:other').remember('create')

    expect(createQueryMemory(storage, 'palette:acme').recall()).toBe('theme')
    expect(createQueryMemory(storage, 'palette:other').recall()).toBe('create')
  })

  it('forgets on request and when the query is blank', () => {
    const storage = fakeStorage()
    const memory = createQueryMemory(storage, 'palette:acme')
    memory.remember('theme')
    memory.forget()
    expect(memory.recall()).toBe('')

    memory.remember('theme')
    memory.remember('   ')
    expect(storage.data.has('palette:acme')).toBe(false)
  })

  it('caps what it stores', () => {
    const memory = createQueryMemory(fakeStorage(), 'palette:acme')
    memory.remember('x'.repeat(MAX_REMEMBERED_QUERY + 50))

    expect(memory.recall()).toHaveLength(MAX_REMEMBERED_QUERY)
  })

  it('remembers nothing without a key or storage', () => {
    expect(createQueryMemory(fakeStorage(), undefined).recall()).toBe('')
    const memory = createQueryMemory(undefined, 'palette:acme')
    memory.remember('theme')
    expect(memory.recall()).toBe('')
  })

  it('survives a storage that throws', () => {
    const broken = {
      getItem: () => { throw new Error('denied') },
      setItem: () => { throw new Error('quota') },
      removeItem: () => { throw new Error('denied') }
    }
    const memory = createQueryMemory(broken, 'palette:acme')

    expect(() => memory.remember('theme')).not.toThrow()
    expect(() => memory.forget()).not.toThrow()
    expect(memory.recall()).toBe('')
  })
})
