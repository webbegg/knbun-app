import { describe, expect, it } from 'vitest'
import type { IdeaProposal } from '#layers/ideas/shared/domain'
import { KEEP_OFFERS_MAX, keepButtons, keepOfferFor, keepOffersFor, keepOffersKey, loadKeepOffers, saveKeepOffers } from './keep-offer'
import type { KeepOffer } from './keep-offer'

describe('the keep offers kept for this tab (backlog C1)', () => {
  const memory = () => {
    const data = new Map<string, string>()
    return {
      data,
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => {
        data.set(k, v)
      },
      removeItem: (k: string) => {
        data.delete(k)
      }
    }
  }
  const offer = (n: number): KeepOffer => ({ ideaId: 'i1', ideaTitle: 'An idea', proposalId: `p${n}`, projectId: null, text: `line ${n}` })

  it('survives a reload of the tab, per user', () => {
    const storage = memory()
    saveKeepOffers(storage, 'u1', [offer(1), offer(2)])
    expect(loadKeepOffers(storage, 'u1')).toEqual([offer(1), offer(2)])
    expect(loadKeepOffers(storage, 'u2')).toEqual([])
    expect(keepOffersKey('u1')).not.toBe(keepOffersKey('u2'))
    saveKeepOffers(storage, 'u1', [])
    expect(storage.data.has(keepOffersKey('u1'))).toBe(false)
  })

  it('never hands one account\'s cards to another signing in on the same tab (review R4-002)', () => {
    const storage = memory()
    saveKeepOffers(storage, 'u1', [offer(1)])
    saveKeepOffers(storage, 'u2', [offer(2)])
    // After hydration: the stored ones, then those added meanwhile.
    expect(keepOffersFor({ owner: null, offers: [offer(3)] }, 'u1', storage)).toEqual({ owner: 'u1', offers: [offer(1), offer(3)] })
    expect(keepOffersFor({ owner: 'u1', offers: [offer(3)] }, 'u1', storage)).toEqual({ owner: 'u1', offers: [offer(3)] })
    // Another account: only its own stored cards.
    expect(keepOffersFor({ owner: 'u1', offers: [offer(1), offer(3)] }, 'u2', storage)).toEqual({ owner: 'u2', offers: [offer(2)] })
    // Signed out: none.
    expect(keepOffersFor({ owner: 'u1', offers: [offer(1)] }, null, storage)).toEqual({ owner: null, offers: [] })
  })

  it('keeps the newest few, drops what is not an offer, and never throws', () => {
    const storage = memory()
    saveKeepOffers(storage, 'u1', Array.from({ length: KEEP_OFFERS_MAX + 2 }, (_, i) => offer(i)))
    expect(loadKeepOffers(storage, 'u1').map(o => o.proposalId)[0]).toBe('p2')
    storage.data.set(keepOffersKey('u1'), JSON.stringify([offer(1), { proposalId: 3 }, null, 'x']))
    expect(loadKeepOffers(storage, 'u1')).toEqual([offer(1)])
    storage.data.set(keepOffersKey('u1'), '{not json')
    expect(loadKeepOffers(storage, 'u1')).toEqual([])
    const full = {
      ...memory(),
      setItem: () => {
        throw new Error('QuotaExceededError')
      }
    }
    expect(() => saveKeepOffers(full, 'u1', [offer(1)])).not.toThrow()
    expect(loadKeepOffers(undefined, 'u1')).toEqual([])
  })
})

const idea = { id: 'i1', title: 'An idea' }
const enrich = { projectId: 'proj1', documents: [{ documentId: null, title: 'Spec', kind: 'spec', body: 'b', baseVersion: null }] }
const proposal = (over: Partial<IdeaProposal>): Pick<IdeaProposal, 'id' | 'kind' | 'state' | 'rejectReason' | 'payload'> =>
  ({ id: 'p1', kind: 'enrich_project', state: 'edited', rejectReason: null, payload: enrich as IdeaProposal['payload'], ...over })

describe('keepOfferFor', () => {
  it('offers after an edited accept, with an empty line', () => {
    expect(keepOfferFor(idea, proposal({ state: 'edited' }))).toEqual({
      ideaId: 'i1', ideaTitle: 'An idea', proposalId: 'p1', projectId: 'proj1', text: ''
    })
  })

  it('offers after a reject with a reason, prefilled with it', () => {
    const offer = keepOfferFor(idea, proposal({ state: 'rejected', rejectReason: 'Too vague' }))
    expect(offer?.text).toBe('Too vague')
  })

  it('never offers for an unedited accept, a reject without a reason, or a pending proposal', () => {
    expect(keepOfferFor(idea, proposal({ state: 'accepted' }))).toBeNull()
    expect(keepOfferFor(idea, proposal({ state: 'rejected', rejectReason: null }))).toBeNull()
    expect(keepOfferFor(idea, proposal({ state: 'rejected', rejectReason: '   ' }))).toBeNull()
    expect(keepOfferFor(idea, proposal({ state: 'pending' }))).toBeNull()
  })

  it('has a project only for the kinds that carry one', () => {
    expect(keepOfferFor(idea, proposal({ kind: 'create_issues', payload: { projectId: 'p9', teamKey: 'K', issues: [] } as unknown as IdeaProposal['payload'] }))?.projectId).toBe('p9')
    expect(keepOfferFor(idea, proposal({ kind: 'new_project', payload: { name: 'A', description: '', pitch: '' } as unknown as IdeaProposal['payload'] }))?.projectId).toBeNull()
    expect(keepOfferFor(idea, proposal({ kind: 'discard', state: 'rejected', rejectReason: 'no', payload: { reason: 'x' } as unknown as IdeaProposal['payload'] }))?.projectId).toBeNull()
  })
})

describe('keepButtons', () => {
  it('disables the keep buttons while the line is empty, never "Just this time"', () => {
    expect(keepButtons({ text: '', projectId: 'p', projectName: 'Atlas' })).toEqual({ project: false, workspace: false, projectLabel: 'Keep for Atlas' })
    expect(keepButtons({ text: '   ', projectId: 'p', projectName: 'Atlas' }).workspace).toBe(false)
  })

  it('enables both with a line and a known project', () => {
    expect(keepButtons({ text: 'Prefer short specs', projectId: 'p', projectName: 'Atlas' })).toEqual({ project: true, workspace: true, projectLabel: 'Keep for Atlas' })
  })

  it('has no project button without a project, or one the person cannot see', () => {
    expect(keepButtons({ text: 'x', projectId: null, projectName: null })).toEqual({ project: null, workspace: true, projectLabel: null })
    expect(keepButtons({ text: 'x', projectId: 'p', projectName: null }).project).toBeNull()
  })

  it('disables both past the server\'s limit', () => {
    const long = 'x'.repeat(501)
    expect(keepButtons({ text: long, projectId: 'p', projectName: 'Atlas' })).toMatchObject({ project: false, workspace: false })
  })
})
