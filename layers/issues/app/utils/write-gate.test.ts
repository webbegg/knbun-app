import { describe, expect, it, vi } from 'vitest'
import { createWriteGate } from './write-gate'

describe('createWriteGate', () => {
  it('runs work at once when no local write is in flight', () => {
    const gate = createWriteGate()
    const work = vi.fn()
    gate.whenIdle('a', work)
    expect(work).toHaveBeenCalledOnce()
  })

  it('holds work until every write has ended, running each key once', () => {
    const gate = createWriteGate()
    const endFirst = gate.begin()
    const endSecond = gate.begin()
    const a = vi.fn()
    const b = vi.fn()
    gate.whenIdle('a', a)
    gate.whenIdle('a', a)
    gate.whenIdle('b', b)

    endFirst()
    expect(a).not.toHaveBeenCalled()
    endSecond()
    endSecond() // ending twice is harmless
    expect(a).toHaveBeenCalledOnce()
    expect(b).toHaveBeenCalledOnce()
    expect(gate.pending()).toBe(0)
  })

  it('keeps the latest work for a key', () => {
    const gate = createWriteGate()
    const end = gate.begin()
    const old = vi.fn()
    const latest = vi.fn()
    gate.whenIdle('k', old)
    gate.whenIdle('k', latest)
    end()
    expect(old).not.toHaveBeenCalled()
    expect(latest).toHaveBeenCalledOnce()
  })
})
