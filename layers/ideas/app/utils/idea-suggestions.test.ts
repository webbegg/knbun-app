import { describe, expect, it } from 'vitest'
import { suggestionActions, suggestionLine } from './idea-suggestions'

describe('suggestionActions', () => {
  it('lets owners and admins reopen or dismiss, and members neither (backlog A6)', () => {
    expect(suggestionActions('owner')).toEqual({ reopen: true, dismiss: true })
    expect(suggestionActions('admin')).toEqual({ reopen: true, dismiss: true })
    expect(suggestionActions('member')).toEqual({ reopen: false, dismiss: false })
  })

  it('offers nothing before the workspace has loaded', () => {
    expect(suggestionActions(undefined)).toEqual({ reopen: false, dismiss: false })
  })
})

describe('suggestionLine', () => {
  const base = { ideaId: 'i', title: 'T', createdAt: 1 }

  it('says the answer, else why it was archived, else nothing', () => {
    expect(suggestionLine({ ...base, answer: 'It fits.', archivedReason: 'All proposals rejected' })).toBe('It fits.')
    expect(suggestionLine({ ...base, answer: null, archivedReason: 'All proposals rejected' })).toBe('All proposals rejected')
    expect(suggestionLine({ ...base, answer: null, archivedReason: null })).toBeNull()
  })
})
