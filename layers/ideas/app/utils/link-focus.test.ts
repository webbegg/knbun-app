import { describe, expect, it } from 'vitest'
import { focusAfterRemove } from './link-focus'

describe('focusAfterRemove', () => {
  it('moves to the link that took the removed one\'s place', () => {
    expect(focusAfterRemove(3, 0)).toBe(0)
    expect(focusAfterRemove(3, 1)).toBe(1)
  })

  it('moves to the previous link when the last one goes', () => {
    expect(focusAfterRemove(3, 2)).toBe(1)
  })

  it('moves to "Add link" when no link is left', () => {
    expect(focusAfterRemove(1, 0)).toBe('add')
  })
})
