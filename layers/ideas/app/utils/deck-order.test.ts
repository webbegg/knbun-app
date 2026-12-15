import { describe, expect, it } from 'vitest'
import type { IdeaProposal } from '#layers/ideas/shared/domain'
import type { AxisLevel } from '#layers/ideas/shared/ideas'
import { asideOrder, deckOrder } from './deck-order'
import type { DeckEntry } from './deck-order'

const axis = (level: AxisLevel) => ({ level, reason: 'because' })

function proposal(id: string, over: { evidence?: AxisLevel, fit?: AxisLevel, createdAt?: number, state?: IdeaProposal['state'], round?: number, aside?: boolean } = {}): IdeaProposal {
  return {
    id,
    round: over.round ?? 1,
    kind: 'discard',
    state: over.state ?? 'pending',
    why: 'why',
    changes: ['change'],
    axes: { fit: axis(over.fit ?? 'medium'), evidence: axis(over.evidence ?? 'medium'), effort: axis('low'), reversibility: axis('low') },
    payload: { reason: 'no' },
    applied: null,
    applyError: null,
    rejectReason: null,
    decidedAt: null,
    createdAt: over.createdAt ?? 1000,
    revisedAt: null,
    previous: null,
    aside: over.aside ?? false,
    asideDraft: null,
    messages: []
  }
}

const idea = (id: string, over: { round?: number, awaitingInput?: boolean } = {}) => ({ id, title: `Idea ${id}`, round: over.round ?? 1, awaitingInput: over.awaitingInput ?? false, replyingProposalId: null })
const entry = (ideaOver: Parameters<typeof idea>[1], p: IdeaProposal, ideaId = 'i1'): DeckEntry => ({ idea: idea(ideaId, ideaOver), proposal: p })
const ids = (entries: readonly DeckEntry[]) => entries.map(e => e.proposal.id)

describe('deckOrder', () => {
  it('puts ideas awaiting input first (yes before no)', () => {
    const out = deckOrder([
      entry({}, proposal('quiet', { evidence: 'high' }), 'i1'),
      entry({ awaitingInput: true }, proposal('asking', { evidence: 'low' }), 'i2')
    ])
    expect(ids(out)).toEqual(['asking', 'quiet'])
  })

  it('then Evidence level descending, high > medium > low', () => {
    const out = deckOrder([
      entry({}, proposal('low', { evidence: 'low' })),
      entry({}, proposal('high', { evidence: 'high' })),
      entry({}, proposal('medium', { evidence: 'medium' }))
    ])
    expect(ids(out)).toEqual(['high', 'medium', 'low'])
  })

  it('then Fit level descending', () => {
    const out = deckOrder([
      entry({}, proposal('low', { fit: 'low' })),
      entry({}, proposal('high', { fit: 'high' })),
      entry({}, proposal('medium', { fit: 'medium' }))
    ])
    expect(ids(out)).toEqual(['high', 'medium', 'low'])
  })

  it('then created_at ascending, oldest first', () => {
    const out = deckOrder([
      entry({}, proposal('new', { createdAt: 3000 })),
      entry({}, proposal('old', { createdAt: 1000 })),
      entry({}, proposal('mid', { createdAt: 2000 }))
    ])
    expect(ids(out)).toEqual(['old', 'mid', 'new'])
  })

  it('applies the keys in order: awaiting beats evidence beats fit beats age', () => {
    const out = deckOrder([
      entry({}, proposal('c-evidence-high', { evidence: 'high', fit: 'low', createdAt: 1 })),
      entry({}, proposal('d-fit-high', { evidence: 'medium', fit: 'high', createdAt: 1 })),
      entry({}, proposal('e-old', { evidence: 'medium', fit: 'medium', createdAt: 1 })),
      entry({}, proposal('f-young', { evidence: 'medium', fit: 'medium', createdAt: 2 })),
      entry({ awaitingInput: true }, proposal('a-asking', { evidence: 'low', fit: 'low', createdAt: 9 }), 'i2')
    ])
    expect(ids(out)).toEqual(['a-asking', 'c-evidence-high', 'd-fit-high', 'e-old', 'f-young'])
  })

  it('leaves out proposals that are not pending', () => {
    const out = deckOrder([
      entry({}, proposal('pending')),
      entry({}, proposal('accepted', { state: 'accepted' })),
      entry({}, proposal('edited', { state: 'edited' })),
      entry({}, proposal('rejected', { state: 'rejected' }))
    ])
    expect(ids(out)).toEqual(['pending'])
  })

  it('leaves out proposals of earlier rounds: only the idea’s current round reaches the deck', () => {
    const out = deckOrder([
      entry({ round: 2 }, proposal('old-round', { round: 1 })),
      entry({ round: 2 }, proposal('current', { round: 2 })),
      entry({ round: 2 }, proposal('future', { round: 3 }))
    ])
    expect(ids(out)).toEqual(['current'])
  })

  it('judges each proposal by its own idea’s round', () => {
    const out = deckOrder([
      entry({ round: 1 }, proposal('a', { round: 1 }), 'i1'),
      entry({ round: 3 }, proposal('b', { round: 1 }), 'i2'),
      entry({ round: 3 }, proposal('c', { round: 3, createdAt: 2000 }), 'i2')
    ])
    expect(ids(out)).toEqual(['a', 'c'])
  })

  it('skips proposals put aside: they wait in the Aside tray, not the deck', () => {
    const out = deckOrder([
      entry({}, proposal('deck')),
      entry({}, proposal('aside', { aside: true, evidence: 'high' }))
    ])
    expect(ids(out)).toEqual(['deck'])
  })

  it('is stable for full ties (by id) and does not change its input', () => {
    const input = [entry({}, proposal('b')), entry({}, proposal('a'))]
    expect(ids(deckOrder(input))).toEqual(['a', 'b'])
    expect(ids(input)).toEqual(['b', 'a'])
  })

  it('returns the entries themselves, keeping the idea context for the card', () => {
    const e = entry({}, proposal('p'))
    expect(deckOrder([e])[0]).toBe(e)
  })

  it('is empty with no proposals', () => {
    expect(deckOrder([])).toEqual([])
  })
})

describe('asideOrder', () => {
  it('lists the current round’s pending proposals put aside, oldest first', () => {
    const out = asideOrder([
      entry({ round: 2 }, proposal('late', { round: 2, aside: true, createdAt: 3000 })),
      entry({ round: 2 }, proposal('early', { round: 2, aside: true, createdAt: 1000 })),
      entry({ round: 2 }, proposal('deck', { round: 2 })),
      entry({ round: 2 }, proposal('decided', { round: 2, aside: true, state: 'rejected' })),
      entry({ round: 2 }, proposal('old-round', { round: 1, aside: true }))
    ])
    expect(ids(out)).toEqual(['early', 'late'])
  })

  it('does not change its input and returns the entries themselves', () => {
    const e = entry({}, proposal('a', { aside: true }))
    const input = [e]
    expect(asideOrder(input)[0]).toBe(e)
    expect(input).toHaveLength(1)
  })
})
