import { describe, expect, it } from 'vitest'
import { boardsToRefresh } from './board-refresh'

const open = [
  { boardId: 'child', path: ['top', 'middle'] },
  { boardId: 'other', path: [] }
]

describe('which open boards a live change refetches (S5, D9)', () => {
  it('refetches the open board the change names', () => {
    expect(boardsToRefresh({ scope: 'boards', boardIds: ['other'] }, open)).toEqual({ lists: true, boards: ['other'] })
  })

  it('refetches an open board when an ancestor in its path is named', () => {
    expect(boardsToRefresh({ scope: 'boards', boardIds: ['middle'] }, open)).toEqual({ lists: true, boards: ['child'] })
    expect(boardsToRefresh({ scope: 'boards', boardIds: ['top'] }, open)).toEqual({ lists: true, boards: ['child'] })
  })

  it('ignores an unrelated board but still refetches the boards lists', () => {
    expect(boardsToRefresh({ scope: 'boards', boardIds: ['elsewhere'] }, open)).toEqual({ lists: true, boards: [] })
  })

  it('refetches the lists on any boards change, even an empty one', () => {
    expect(boardsToRefresh({ scope: 'boards', boardIds: [] }, [])).toEqual({ lists: true, boards: [] })
  })

  it('refetches everything on a resync and on a workspace change', () => {
    expect(boardsToRefresh({ scope: 'resync' }, open)).toEqual({ lists: true, boards: ['child', 'other'] })
    expect(boardsToRefresh({ scope: 'workspace' }, open)).toEqual({ lists: true, boards: ['child', 'other'] })
  })
})
