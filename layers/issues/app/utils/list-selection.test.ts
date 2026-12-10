import { describe, expect, it } from 'vitest'
import { actionTargets, stepFocus, toggleSelected } from './list-selection'

const ids = ['a', 'b', 'c']

describe('stepFocus', () => {
  it('starts at the first item when nothing is focused', () => {
    expect(stepFocus(ids, null, 1)).toBe('a')
    expect(stepFocus(ids, null, -1)).toBe('a')
  })

  it('moves and clamps at both ends', () => {
    expect(stepFocus(ids, 'a', 1)).toBe('b')
    expect(stepFocus(ids, 'c', 1)).toBe('c')
    expect(stepFocus(ids, 'a', -1)).toBe('a')
  })

  it('restarts from the top when the focused item disappeared', () => {
    expect(stepFocus(ids, 'gone', 1)).toBe('a')
  })

  it('returns null for an empty list', () => {
    expect(stepFocus([], 'a', 1)).toBeNull()
  })
})

describe('toggleSelected', () => {
  it('adds and removes without mutating the input', () => {
    const start = new Set(['a'])
    expect([...toggleSelected(start, 'b')]).toEqual(['a', 'b'])
    expect([...toggleSelected(start, 'a')]).toEqual([])
    expect([...start]).toEqual(['a'])
  })
})

describe('actionTargets', () => {
  it('prefers the selection, in list order', () => {
    expect(actionTargets(ids, new Set(['c', 'a']), 'b')).toEqual(['a', 'c'])
  })

  it('falls back to the focused item', () => {
    expect(actionTargets(ids, new Set(), 'b')).toEqual(['b'])
    expect(actionTargets(ids, new Set(), null)).toEqual([])
  })

  it('ignores selected ids that are no longer listed', () => {
    expect(actionTargets(ids, new Set(['gone']), 'a')).toEqual(['a'])
  })
})
