import { describe, expect, it } from 'vitest'
import { queryState } from './query-state'

describe('queryState', () => {
  it('is loading with neither data nor an error', () => {
    expect(queryState({ data: undefined, error: null })).toBe('loading')
  })

  it('has failed when an error came and nothing was ever loaded', () => {
    expect(queryState({ data: undefined, error: new Error('down') })).toBe('failed')
  })

  it('is stale when a refetch failed over data loaded before: the data stays, the error shows', () => {
    expect(queryState({ data: [], error: new Error('down') })).toBe('stale')
  })

  it('is ready with data and no error, empty data included', () => {
    expect(queryState({ data: [], error: null })).toBe('ready')
    expect(queryState({ data: { ideas: [] }, error: undefined })).toBe('ready')
  })
})
