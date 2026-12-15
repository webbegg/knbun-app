import { describe, expect, it } from 'vitest'
import type { IdeaDetail, IdeaProposal } from '#layers/ideas/shared/domain'
import type { AxisLevel } from '#layers/ideas/shared/ideas'
import type { SessionState } from '#layers/agents/shared/sessions'
import { attentionCount, deckEntries, evaluationStatus, formatCost, formatReferenceTime, splitRounds } from './idea-display'

const axis = (level: AxisLevel) => ({ level, reason: 'because' })
const proposal = (id: string, round: number, state: IdeaProposal['state'] = 'pending'): IdeaProposal => ({
  id, round, kind: 'discard', state, why: 'why', changes: ['c'],
  axes: { fit: axis('medium'), evidence: axis('medium'), effort: axis('low'), reversibility: axis('low') },
  payload: { reason: 'no' }, applied: null, applyError: null, rejectReason: null, decidedAt: null, createdAt: 1, revisedAt: null,
  previous: null, aside: false, asideDraft: null, messages: []
})
const detail = (over: Partial<IdeaDetail> & { session?: SessionState, question?: string | null }): IdeaDetail => ({
  id: 'i1', title: 'Idea', state: 'proposed', evaluationNote: null, answer: null, archivedReason: null, round: 2, createdBy: null, createdAt: 1, updatedAt: 1, replyingProposalId: null,
  note: 'note', references: [], proposals: [], researchDoc: { id: 'doc1', title: 'Research' },
  evaluation: over.session ? { sessionId: 's1', state: over.session, costUsd: 0.1234, question: over.question ?? null } : null,
  ...over
})

describe('formatReferenceTime', () => {
  it('shows minutes and seconds, and hours when there are any', () => {
    expect(formatReferenceTime(83)).toBe('1:23')
    expect(formatReferenceTime(5)).toBe('0:05')
    expect(formatReferenceTime(3723)).toBe('1:02:03')
    expect(formatReferenceTime(0)).toBe('0:00')
  })
})

describe('formatCost', () => {
  it('shows dollars with cents, or a fraction of a cent', () => {
    expect(formatCost(0)).toBe('$0.00')
    expect(formatCost(0.1234)).toBe('$0.12')
    expect(formatCost(0.004)).toBe('< $0.01')
    expect(formatCost(12)).toBe('$12.00')
  })
})

describe('evaluationStatus', () => {
  it('says nothing for an idea that never ran', () => {
    expect(evaluationStatus(detail({ state: 'new' }))).toBeNull()
  })

  it('reports a working evaluation, a question, and an open one waiting for a decision', () => {
    expect(evaluationStatus(detail({ state: 'evaluating', session: 'active' }))).toMatchObject({ label: 'Working', running: true })
    expect(evaluationStatus(detail({ state: 'evaluating', session: 'pending' }))).toMatchObject({ label: 'Starting', running: true })
    expect(evaluationStatus(detail({ state: 'evaluating', session: 'awaitingInput' }))).toMatchObject({ label: 'Waiting for your answer', running: false })
    expect(evaluationStatus(detail({ state: 'proposed', session: 'active' }))).toMatchObject({ label: 'Open, waiting for your decision', running: false })
  })

  it('reports a finished or ended evaluation with the cost', () => {
    expect(evaluationStatus(detail({ state: 'resolved', session: 'complete' }))).toMatchObject({ label: 'Finished', running: false, cost: '$0.12' })
    expect(evaluationStatus(detail({ state: 'new', session: 'error' }))).toMatchObject({ label: 'Ended', running: false })
  })
})

describe('deckEntries', () => {
  it('pairs every proposal with its idea, awaiting flag and research document', () => {
    const entries = deckEntries([
      detail({ id: 'a', round: 2, session: 'awaitingInput', proposals: [proposal('p1', 2)] }),
      detail({ id: 'b', round: 1, proposals: [proposal('p2', 1)] })
    ])
    expect(entries.map(e => [e.idea.id, e.proposal.id, e.idea.awaitingInput])).toEqual([['a', 'p1', true], ['b', 'p2', false]])
    expect(entries.map(e => e.idea.replyingProposalId)).toEqual([null, null])
    expect(entries[0]!.researchDoc).toEqual({ id: 'doc1', title: 'Research' })
  })
})

describe('deckEntries, a reply run', () => {
  it('carries the proposal a reply run is about, so the card can show it running', () => {
    const entries = deckEntries([detail({ id: 'a', replyingProposalId: 'p1', proposals: [proposal('p1', 2), proposal('p2', 2)] })])
    expect(entries.map(e => e.idea.replyingProposalId)).toEqual(['p1', 'p1'])
  })
})

describe('splitRounds', () => {
  it('separates the current round from the earlier ones, newest round first', () => {
    const { current, earlier } = splitRounds(detail({ round: 3, proposals: [proposal('a', 3), proposal('b', 2), proposal('c', 1), proposal('d', 3)] }))
    expect(current.map(p => p.id)).toEqual(['a', 'd'])
    expect(earlier.map(r => [r.round, r.proposals.map(p => p.id)])).toEqual([[2, ['b']], [1, ['c']]])
  })
})

describe('attentionCount', () => {
  it('counts the deck cards plus ideas awaiting an answer', () => {
    const details = [
      detail({ id: 'a', round: 2, session: 'awaitingInput', state: 'evaluating' }),
      detail({ id: 'b', round: 1, proposals: [proposal('p1', 1), proposal('p2', 1, 'rejected'), proposal('p3', 0)] }),
      detail({ id: 'c', round: 1, proposals: [proposal('p4', 1)] })
    ]
    expect(attentionCount(details)).toBe(3)
  })
})
