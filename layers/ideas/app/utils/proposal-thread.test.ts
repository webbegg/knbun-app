import { describe, expect, it } from 'vitest'
import type { IdeaProposal, ProposalMessage, ProposalVersion } from '#layers/ideas/shared/domain'
import { asideRequest, authorLabel, canReply, restoredDraft, revisionOf, threadState, versionSummary } from './proposal-thread'

const axis = { level: 'medium' as const, reason: 'because' }
const previous = (over: Partial<ProposalVersion> = {}): ProposalVersion => ({
  why: 'Old why', changes: ['old change'], axes: { fit: axis, evidence: axis, effort: axis, reversibility: axis }, payload: { reason: 'old reason' }, ...over
})
const proposal = (over: Partial<IdeaProposal> = {}): Pick<IdeaProposal, 'id' | 'state' | 'aside' | 'previous' | 'revisedAt' | 'asideDraft'> => ({
  id: 'p1', state: 'pending', aside: false, previous: null, revisedAt: null, asideDraft: null, ...over
})

describe('threadState', () => {
  it('shows the proposal a reply run is about as running, and locks decisions on every proposal of the idea', () => {
    expect(threadState({ replyingProposalId: 'p1' }, 'p1')).toEqual({ running: true, locked: true })
    expect(threadState({ replyingProposalId: 'p1' }, 'p2')).toEqual({ running: false, locked: true })
  })

  it('locks nothing when no reply run is going', () => {
    expect(threadState({ replyingProposalId: null }, 'p1')).toEqual({ running: false, locked: false })
  })
})

describe('canReply', () => {
  const free = { running: false, locked: false }

  it('is for owners and admins on a pending proposal in the deck', () => {
    expect(canReply(proposal(), true, free)).toBe(true)
    expect(canReply(proposal(), false, free)).toBe(false)
  })

  it('is closed for a decided proposal, one put aside, and while a reply run goes', () => {
    expect(canReply(proposal({ state: 'accepted' }), true, free)).toBe(false)
    expect(canReply(proposal({ state: 'rejected' }), true, free)).toBe(false)
    expect(canReply(proposal({ aside: true }), true, free)).toBe(false)
    expect(canReply(proposal(), true, { running: true, locked: true })).toBe(false)
    expect(canReply(proposal(), true, { running: false, locked: true })).toBe(false)
  })
})

describe('revisionOf', () => {
  it('is null for a proposal never revised', () => {
    expect(revisionOf(proposal())).toBeNull()
  })

  it('says "Revised after your reply" and offers the previous version', () => {
    const before = previous()
    expect(revisionOf(proposal({ revisedAt: 5, previous: before }))).toEqual({ label: 'Revised after your reply', previous: before })
  })

  it('is null when there is no previous version to show', () => {
    expect(revisionOf(proposal({ revisedAt: 5, previous: null }))).toBeNull()
  })
})

describe('authorLabel', () => {
  const message = (over: Partial<ProposalMessage>): ProposalMessage => ({ id: 'm', authorKind: 'person', author: { id: 'u', name: 'Ada' }, body: 'hi', createdAt: 1, ...over })

  it('names the person, or "knbun" for the agent', () => {
    expect(authorLabel(message({}))).toBe('Ada')
    expect(authorLabel(message({ authorKind: 'agent', author: { id: 'a', name: 'Claude Agent' } }))).toBe('knbun')
  })

  it('falls back when the person\'s account is gone', () => {
    expect(authorLabel(message({ author: null }))).toBe('Someone')
  })
})

describe('asideRequest', () => {
  it('sends no draft when there is nothing to carry', () => {
    expect(asideRequest('', null)).toEqual({})
    expect(asideRequest('   ', null)).toEqual({})
  })

  it('carries the reply, trimmed, the edits, or both', () => {
    expect(asideRequest(' ask more ', null)).toEqual({ draft: { reply: 'ask more' } })
    expect(asideRequest('', { name: 'X' })).toEqual({ draft: { edits: { name: 'X' } } })
    expect(asideRequest('hmm', { name: 'X' })).toEqual({ draft: { reply: 'hmm', edits: { name: 'X' } } })
  })
})

describe('restoredDraft', () => {
  it('is empty without a draft', () => {
    expect(restoredDraft(null)).toEqual({ reply: '', edits: null })
  })

  it('gives back the reply and the edits that were set aside', () => {
    expect(restoredDraft({ reply: 'hmm', edits: { name: 'X' } })).toEqual({ reply: 'hmm', edits: { name: 'X' } })
    expect(restoredDraft({ edits: { name: 'X' } })).toEqual({ reply: '', edits: { name: 'X' } })
    expect(restoredDraft({ reply: 'hmm' })).toEqual({ reply: 'hmm', edits: null })
  })
})

describe('versionSummary', () => {
  it('lists what each kind of payload held', () => {
    expect(versionSummary('discard', { reason: 'Not now' })).toEqual(['Reason: Not now'])
    expect(versionSummary('new_project', { name: 'Atlas', description: 'd', pitch: 'p' })).toEqual(['Project: Atlas'])
    expect(versionSummary('create_issues', { projectId: 'p', teamKey: 'K', issues: [{ title: 'One', description: '' }, { title: 'Two', description: '' }] })).toEqual(['Issue: One', 'Issue: Two'])
    expect(versionSummary('enrich_project', {
      projectId: 'p', documents: [{ documentId: null, title: 'Spec', kind: 'spec', body: 'b', baseVersion: null }]
    })).toEqual(['Document: Spec'])
  })
})
