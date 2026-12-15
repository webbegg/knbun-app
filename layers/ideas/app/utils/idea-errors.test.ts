import { describe, expect, it } from 'vitest'
import { ideaFailure } from './idea-errors'

const conflict = (reason: string, statusMessage = 'server words') => ({ statusCode: 409, statusMessage, data: { statusCode: 409, statusMessage, data: { reason } } })

describe('ideaFailure', () => {
  it('says a stale proposal in the spec words and offers a reload', () => {
    const failure = ideaFailure(conflict('ProposalStale'))
    expect(failure.description).toBe('The document changed since you read it; reload')
    expect(failure.reload).toBe(true)
    expect(failure.retry).toBe(false)
  })

  it('offers a retry when applying failed, keeping the server\'s detail', () => {
    const failure = ideaFailure(conflict('ApplyFailed', 'Only part of it was applied (1 of 3): the team is full. Accept again to retry what is missing.'))
    expect(failure.title).toBe('Only part of it was applied')
    expect(failure.description).toContain('the team is full')
    expect(failure.retry).toBe(true)
  })

  it.each([
    ['ProposalDeciding', 'being decided'],
    ['ProposalRevising', 'revising'],
    ['IdeaAlreadyUsed', 'already accepted'],
    ['ProposalDecided', 'already decided'],
    ['ProposalNotCurrent', 'earlier evaluation'],
    ['IdeaNotNew', 'not waiting'],
    ['IdeaNotClosed', 'still being'],
    ['NotAwaitingAnswer', 'not waiting for an answer'],
    ['EvaluationRunning', 'already running'],
    ['agent_busy', 'busy'],
    ['agent_budget_reached', 'budget'],
    ['agent_not_configured', 'not set up'],
    ['agent_secret_missing', 'not set up']
  ])('maps %s to plain words', (reason, fragment) => {
    const failure = ideaFailure(conflict(reason))
    expect(failure.description.toLowerCase()).toContain(fragment)
    expect(failure.retry).toBe(false)
  })

  it('says a closed evaluation in the spec words', () => {
    const failure = ideaFailure(conflict('EvaluationClosed'))
    expect(failure.description).toBe('This evaluation is closed; evaluate again to continue')
    expect(failure.retry).toBe(false)
  })

  it('says a full conversation in the spec words', () => {
    expect(ideaFailure(conflict('SessionFull')).description).toBe('This evaluation\'s conversation is full; evaluate again to continue')
  })

  it('says what cannot be kept as guidance', () => {
    expect(ideaFailure(conflict('NotKeepable')).description.toLowerCase()).toContain('edited')
  })

  it('falls back to the server message for an unknown reason', () => {
    expect(ideaFailure(conflict('Whatever', 'Something specific')).description).toBe('Something specific')
  })

  it('reads a 403 as missing rights', () => {
    expect(ideaFailure({ statusCode: 403, statusMessage: 'Forbidden' }).description).toBe('Only owners and admins can do this.')
  })

  it('reads a 404 as an idea that is gone', () => {
    expect(ideaFailure({ statusCode: 404, statusMessage: 'Not found' }).description).toBe('This idea or proposal no longer exists.')
  })

  it('reads an error with no status as knbun being unreachable', () => {
    expect(ideaFailure(new TypeError('fetch failed')).description).toBe('knbun is unreachable. Try again in a moment.')
  })

  it('uses the first validation message of a 400', () => {
    const failure = ideaFailure({ statusCode: 400, statusMessage: 'Invalid request', data: { data: { issues: [{ message: 'documents: list at least 1 document' }] } } })
    expect(failure.description).toBe('documents: list at least 1 document')
  })
})
