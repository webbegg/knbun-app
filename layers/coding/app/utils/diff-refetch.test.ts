import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DIFF_REFETCH_MS, diffRefetcher } from './diff-refetch'

// Changes refetches the diff as the session changes (M6 S6). The diff can list thousands of files,
// so a run's activities refetch it at most every DIFF_REFETCH_MS; a run's end at once.

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('the diff refetcher', () => {
  it('refetches at once on the first activity, then at most once per interval for the rest', () => {
    const refetch = vi.fn()
    const r = diffRefetcher(refetch)
    r.activity()
    expect(refetch).toHaveBeenCalledTimes(1)
    for (let i = 0; i < 20; i++) r.activity()
    expect(refetch).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(DIFF_REFETCH_MS)
    expect(refetch).toHaveBeenCalledTimes(2)
    vi.advanceTimersByTime(DIFF_REFETCH_MS * 3)
    expect(refetch).toHaveBeenCalledTimes(2)
  })

  it('keeps refetching once per interval under continuous activity, and an activity right after a run ends is throttled again', () => {
    const refetch = vi.fn()
    const r = diffRefetcher(refetch)
    for (let t = 0; t < 4 * DIFF_REFETCH_MS; t += 500) {
      r.activity()
      vi.advanceTimersByTime(500)
    }
    expect(refetch).toHaveBeenCalledTimes(5)
    r.runEnded()
    r.activity()
    expect(refetch).toHaveBeenCalledTimes(7)
    r.activity()
    expect(refetch).toHaveBeenCalledTimes(7)
  })

  it('refetches at once when a run ends, dropping the pending one', () => {
    const refetch = vi.fn()
    const r = diffRefetcher(refetch)
    r.activity()
    r.activity()
    r.runEnded()
    expect(refetch).toHaveBeenCalledTimes(2)
    vi.advanceTimersByTime(DIFF_REFETCH_MS * 2)
    expect(refetch).toHaveBeenCalledTimes(2)
  })

  it('stops when disposed', () => {
    const refetch = vi.fn()
    const r = diffRefetcher(refetch)
    r.activity()
    r.activity()
    r.dispose()
    vi.advanceTimersByTime(DIFF_REFETCH_MS * 2)
    expect(refetch).toHaveBeenCalledTimes(1)
  })
})
