import { describe, expect, it } from 'vitest'
import type { IdeaProposal } from '#layers/ideas/shared/domain'
import { keepButtons, keepOfferFor } from './keep-offer'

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
