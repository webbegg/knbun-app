import { describe, expect, it } from 'vitest'
import { canDecide, canDeleteIdea, ideaActions } from './idea-rights'

describe('canDecide', () => {
  it('is for owners and admins only', () => {
    expect(canDecide('owner')).toBe(true)
    expect(canDecide('admin')).toBe(true)
    expect(canDecide('member')).toBe(false)
    expect(canDecide(undefined)).toBe(false)
  })
})

describe('canDeleteIdea', () => {
  it('lets owners, admins and the capturer delete, and nobody else', () => {
    expect(canDeleteIdea('owner', 'u1', 'u9')).toBe(true)
    expect(canDeleteIdea('admin', null, 'u9')).toBe(true)
    expect(canDeleteIdea('member', 'u1', 'u1')).toBe(true)
    expect(canDeleteIdea('member', 'u1', 'u2')).toBe(false)
    expect(canDeleteIdea('member', null, 'u2')).toBe(false)
    expect(canDeleteIdea('member', 'u1', undefined)).toBe(false)
  })
})

describe('ideaActions', () => {
  const asOwner = (state: Parameters<typeof ideaActions>[0], awaiting = false) => ideaActions(state, awaiting, 'owner')

  it('offers Evaluate now only for a new idea', () => {
    expect(asOwner('new').evaluate).toBe(true)
    for (const state of ['evaluating', 'proposed', 'resolved', 'archived'] as const) expect(asOwner(state).evaluate).toBe(false)
  })

  it('offers Evaluate again only for a resolved or archived idea', () => {
    expect(asOwner('resolved').evaluateAgain).toBe(true)
    expect(asOwner('archived').evaluateAgain).toBe(true)
    for (const state of ['new', 'evaluating', 'proposed'] as const) expect(asOwner(state).evaluateAgain).toBe(false)
  })

  it('offers an answer only while the session awaits input', () => {
    expect(asOwner('evaluating', true).answer).toBe(true)
    expect(asOwner('evaluating', false).answer).toBe(false)
  })

  it('gives members none of the evaluation actions', () => {
    expect(ideaActions('new', false, 'member')).toEqual({ evaluate: false, evaluateAgain: false, answer: false })
    expect(ideaActions('archived', false, 'member')).toEqual({ evaluate: false, evaluateAgain: false, answer: false })
    expect(ideaActions('evaluating', true, 'member').answer).toBe(false)
  })
})
