import { describe, expect, it } from 'vitest'
import { deckReducer, emptyDeck, pagerOf } from './deck-pager'
import type { DeckAction, DeckState } from './deck-pager'

const run = (actions: DeckAction[], from: DeckState = emptyDeck()) => actions.reduce(deckReducer, from)
const loaded = (...ids: string[]) => run([{ type: 'sync', ids }])

describe('deck pager', () => {
  it('starts empty, with no pager', () => {
    const state = emptyDeck()
    expect(state.currentId).toBeNull()
    expect(pagerOf(state)).toEqual({ position: 0, total: 0, label: '', hasPrev: false, hasNext: false, newCount: 0 })
  })

  it('shows the first card of the first load, as "1 / 3", with nothing new', () => {
    const state = loaded('a', 'b', 'c')
    expect(state.currentId).toBe('a')
    expect(pagerOf(state)).toMatchObject({ position: 1, total: 3, label: '1 / 3', hasPrev: false, hasNext: true, newCount: 0 })
  })

  it('pages next and previous, and stops at the ends', () => {
    let state = loaded('a', 'b', 'c')
    state = run([{ type: 'next' }], state)
    expect(state.currentId).toBe('b')
    expect(pagerOf(state).label).toBe('2 / 3')
    state = run([{ type: 'next' }, { type: 'next' }], state)
    expect(state.currentId).toBe('c')
    expect(pagerOf(state)).toMatchObject({ label: '3 / 3', hasNext: false, hasPrev: true })
    state = run([{ type: 'prev' }, { type: 'prev' }, { type: 'prev' }], state)
    expect(state.currentId).toBe('a')
  })

  it('does nothing when paging an empty deck', () => {
    expect(run([{ type: 'next' }, { type: 'prev' }]).currentId).toBeNull()
  })

  describe('arrivals', () => {
    it('never replaces the card being read, and counts the arrival as new', () => {
      const state = run([{ type: 'next' }, { type: 'sync', ids: ['a', 'b', 'n', 'c'] }], loaded('a', 'b', 'c'))
      expect(state.currentId).toBe('b')
      expect(pagerOf(state)).toMatchObject({ position: 2, total: 4, label: '2 / 4', newCount: 1 })
    })

    it('keeps the current card even when the arrival sorts before it', () => {
      const state = run([{ type: 'sync', ids: ['n', 'a', 'b'] }], loaded('a', 'b'))
      expect(state.currentId).toBe('a')
      expect(pagerOf(state)).toMatchObject({ position: 2, label: '2 / 3', newCount: 1 })
    })

    it('adds up arrivals across syncs without counting the same one twice', () => {
      const state = run([
        { type: 'sync', ids: ['a', 'b', 'n1'] },
        { type: 'sync', ids: ['a', 'b', 'n1', 'n2'] },
        { type: 'sync', ids: ['a', 'b', 'n1', 'n2'] }
      ], loaded('a', 'b'))
      expect(pagerOf(state).newCount).toBe(2)
    })

    it('clears a new arrival when its card is seen (paged to)', () => {
      let state = run([{ type: 'sync', ids: ['a', 'b', 'n'] }], loaded('a', 'b'))
      expect(pagerOf(state).newCount).toBe(1)
      state = run([{ type: 'next' }], state)
      expect(pagerOf(state).newCount).toBe(1)
      state = run([{ type: 'next' }], state)
      expect(state.currentId).toBe('n')
      expect(pagerOf(state).newCount).toBe(0)
    })

    it('clears the count when the person dismisses the badge', () => {
      const state = run([{ type: 'sync', ids: ['a', 'n1', 'n2'] }, { type: 'seen' }], loaded('a'))
      expect(state.currentId).toBe('a')
      expect(pagerOf(state).newCount).toBe(0)
    })

    it('jumps to the first new card on request, and clears the count', () => {
      const state = run([{ type: 'sync', ids: ['a', 'b', 'n1', 'n2'] }, { type: 'showNew' }], loaded('a', 'b'))
      expect(state.currentId).toBe('n1')
      expect(pagerOf(state).newCount).toBe(1)
    })

    it('makes an arrival the current card when nothing was being read', () => {
      const state = run([{ type: 'sync', ids: ['n'] }], loaded())
      expect(state.currentId).toBe('n')
      expect(pagerOf(state).newCount).toBe(0)
    })

    it('forgets a new arrival that was decided elsewhere before it was seen', () => {
      const state = run([{ type: 'sync', ids: ['a', 'n'] }, { type: 'sync', ids: ['a'] }], loaded('a'))
      expect(pagerOf(state)).toMatchObject({ total: 1, newCount: 0 })
    })
  })

  describe('removal', () => {
    it('moves to the next card when the current one is decided', () => {
      const state = run([{ type: 'next' }, { type: 'sync', ids: ['a', 'c'] }], loaded('a', 'b', 'c'))
      expect(state.currentId).toBe('c')
      expect(pagerOf(state).label).toBe('2 / 2')
    })

    it('moves to the previous card when the last one is decided', () => {
      const state = run([{ type: 'next' }, { type: 'next' }, { type: 'sync', ids: ['a', 'b'] }], loaded('a', 'b', 'c'))
      expect(state.currentId).toBe('b')
    })

    it('shows the first card after the first is decided', () => {
      expect(run([{ type: 'sync', ids: ['b', 'c'] }], loaded('a', 'b', 'c')).currentId).toBe('b')
    })

    it('empties the deck when the only card is decided', () => {
      const state = run([{ type: 'sync', ids: [] }], loaded('a'))
      expect(state.currentId).toBeNull()
      expect(pagerOf(state).total).toBe(0)
    })

    it('keeps the current card when another one is decided, and re-numbers the pager', () => {
      const state = run([{ type: 'next' }, { type: 'sync', ids: ['b', 'c'] }], loaded('a', 'b', 'c'))
      expect(state.currentId).toBe('b')
      expect(pagerOf(state).label).toBe('1 / 2')
    })

    it('does not show an arrival in place of a decided card unless it is the next one', () => {
      // `b` was current and is decided while `n` arrives in the same sync: `c` follows `b`.
      const state = run([{ type: 'next' }, { type: 'sync', ids: ['a', 'n', 'c'] }], loaded('a', 'b', 'c'))
      expect(state.currentId).toBe('c')
      expect(pagerOf(state).newCount).toBe(1)
    })

    it('clears the count of an arrival that becomes the current card after a removal', () => {
      const state = run([{ type: 'sync', ids: ['a', 'n'] }, { type: 'sync', ids: ['n'] }], loaded('a'))
      expect(state.currentId).toBe('n')
      expect(pagerOf(state).newCount).toBe(0)
    })
  })
})
