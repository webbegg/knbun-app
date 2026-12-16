import { afterEach, describe, expect, it, vi } from 'vitest'
import { assembleDetails, batchChanges, boardFetchPlan, createBoardHints } from './board-refresh'
import type { IdeaDetail, IdeaSummary } from '#layers/ideas/shared/domain'

const summary = (id: string, updatedAt = 1): IdeaSummary => ({
  id, title: id, state: 'proposed', evaluationNote: null, answer: null, archivedReason: null, round: 1, createdBy: null, createdAt: 0, updatedAt
})
const detail = (id: string, updatedAt = 1): IdeaDetail => ({
  ...summary(id, updatedAt), note: '', references: [], proposals: [], evaluation: null, replyingProposalId: null, researchDoc: null
})

describe('boardFetchPlan (follow-up R4-002: no refetch storm)', () => {
  it('fetches every active idea on a full refresh', () => {
    expect(boardFetchPlan([summary('a'), summary('b')], [detail('a'), detail('b')], 'all').fetch).toEqual(['a', 'b'])
  })

  it('fetches every active idea when nothing was loaded before', () => {
    expect(boardFetchPlan([summary('a'), summary('b')], undefined, new Set(['a'])).fetch).toEqual(['a', 'b'])
  })

  it('on a live change, fetches only the changed idea and keeps the others as loaded', () => {
    const plan = boardFetchPlan([summary('a'), summary('b'), summary('c')], [detail('a'), detail('b'), detail('c')], new Set(['b']))
    expect(plan.fetch).toEqual(['b'])
    expect([...plan.keep.keys()]).toEqual(['a', 'c'])
  })

  it('also fetches an idea that is new to the board or whose summary moved on', () => {
    const plan = boardFetchPlan([summary('a', 2), summary('b'), summary('new')], [detail('a', 1), detail('b')], new Set())
    expect(plan.fetch).toEqual(['a', 'new'])
  })

  it('ignores a changed id that is not active (archived, deleted, or not in play)', () => {
    expect(boardFetchPlan([summary('a')], [detail('a')], new Set(['gone'])).fetch).toEqual([])
  })

  it('always fetches an idea still evaluating: its session (question, state) changes without an ideas change (review R3-001)', () => {
    const evaluating = { ...summary('e'), state: 'evaluating' as const }
    expect(boardFetchPlan([evaluating, summary('p')], [detail('e'), detail('p')], new Set()).fetch).toEqual(['e'])
  })

  it('also fetches a proposed idea whose session or reply is running: they change without an ideas change (backlog C2)', () => {
    const evaluation = (state: NonNullable<IdeaDetail['evaluation']>['state']) => ({ sessionId: 's', state, costUsd: 0, question: null })
    const loaded = [
      { ...detail('active'), evaluation: evaluation('active') },
      { ...detail('pending'), evaluation: evaluation('pending') },
      { ...detail('replying'), replyingProposalId: 'p1' },
      // Waiting for an answer is not running (its answer is announced), so no fetch on every change.
      { ...detail('waiting'), evaluation: evaluation('awaitingInput') },
      { ...detail('done'), evaluation: evaluation('complete') },
      detail('none')
    ]
    expect(boardFetchPlan(loaded.map(d => summary(d.id)), loaded, new Set()).fetch).toEqual(['active', 'pending', 'replying'])
  })
})

describe('assembleDetails', () => {
  it('lists details in the order of the active ideas, fetched ones replacing kept ones', () => {
    const keep = new Map([['a', detail('a')], ['c', detail('c')]])
    const fetched = [detail('b', 5)]
    expect(assembleDetails([summary('a'), summary('b', 5), summary('c')], keep, fetched).map(d => [d.id, d.updatedAt]))
      .toEqual([['a', 1], ['b', 5], ['c', 1]])
  })
})

describe('createBoardHints', () => {
  it('loads everything with no stored board, then only what live changes named since the stored one began', () => {
    const hints = createBoardHints()
    const first = hints.begin('ws', undefined)
    expect(first.hint).toBe('all')
    expect(hints.begin('ws', first.seen).hint).toEqual(new Set())
    hints.changed('ws', ['a'])
    hints.changed('ws', ['b'])
    const second = hints.begin('ws', first.seen)
    expect(second.hint).toEqual(new Set(['a', 'b']))
    expect(hints.begin('ws', second.seen).hint).toEqual(new Set())
  })

  it('a full refresh wins over live changes, per workspace', () => {
    const hints = createBoardHints()
    const ws = hints.begin('ws', undefined).seen
    const other = hints.begin('other', undefined).seen
    hints.changed('ws', ['a'])
    hints.all('ws')
    hints.changed('ws', ['b'])
    hints.changed('other', ['x'])
    expect(hints.begin('ws', ws).hint).toBe('all')
    expect(hints.begin('other', other).hint).toEqual(new Set(['x']))
  })

  it('counts only the board that was stored: a fetch whose result was dropped loses nothing (review R4-001)', () => {
    const hints = createBoardHints()
    const stored = hints.begin('ws', undefined).seen
    hints.changed('ws', ['a'])
    // Fetched, then dropped by the cache: the stored board is still the one before.
    hints.begin('ws', stored)
    hints.changed('ws', ['b'])
    expect(hints.begin('ws', stored).hint).toEqual(new Set(['a', 'b']))
    hints.all('ws')
    hints.begin('ws', stored)
    expect(hints.begin('ws', stored).hint).toBe('all')
  })

  it('still knows a change when an older board ends up stored after a newer one (re-review R3-001)', () => {
    const hints = createBoardHints()
    const older = hints.begin('ws', undefined).seen
    hints.changed('ws', ['a'])
    const newer = hints.begin('ws', older).seen
    hints.begin('ws', newer)
    expect(hints.begin('ws', older).hint).toEqual(new Set(['a']))
  })
})

describe('batchChanges', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('turns a burst of live changes into one refresh per workspace with every changed id', () => {
    vi.useFakeTimers()
    const flush = vi.fn<(slug: string, ids: string[]) => void>()
    const add = batchChanges(200, flush)
    add('ws', 'a')
    add('ws', 'b')
    add('ws', 'a')
    add('other', 'x')
    expect(flush).not.toHaveBeenCalled()
    vi.advanceTimersByTime(200)
    expect(flush.mock.calls).toEqual([['ws', ['a', 'b']], ['other', ['x']]])
    add('ws', 'c')
    vi.advanceTimersByTime(200)
    expect(flush).toHaveBeenLastCalledWith('ws', ['c'])
  })
})
