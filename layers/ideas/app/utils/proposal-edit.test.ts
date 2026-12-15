import { describe, expect, it } from 'vitest'
import type { ProposalPayload } from '#layers/ideas/shared/proposals'
import { proposalDraft, proposalEdits } from './proposal-edit'

const enrich: ProposalPayload = {
  projectId: 'p1',
  documents: [
    { documentId: 'd1', title: 'Spec', kind: 'spec', body: 'old body', baseVersion: 3 },
    { documentId: null, title: 'Notes', kind: 'note', body: 'fresh', baseVersion: null }
  ]
}
const issues: ProposalPayload = { projectId: 'p1', teamKey: 'ENG', issues: [{ title: 'One', description: 'a' }, { title: 'Two', description: 'b' }] }
const project: ProposalPayload = { name: 'Garden', description: 'Plants', pitch: 'A pitch' }
const discard: ProposalPayload = { reason: 'Not now' }

describe('proposalDraft', () => {
  it('copies the payload so editing never touches the stored one', () => {
    const draft = proposalDraft('create_issues', issues) as { issues: { title: string }[] }
    draft.issues[0]!.title = 'Changed'
    expect((issues as unknown as { issues: { title: string }[] }).issues[0]!.title).toBe('One')
  })

  it('drops the stored bases from an enrich draft', () => {
    const draft = proposalDraft('enrich_project', enrich) as { documents: Record<string, unknown>[] }
    expect(draft.documents.every(d => !('baseVersion' in d))).toBe(true)
    expect(draft.documents[0]).toEqual({ documentId: 'd1', title: 'Spec', kind: 'spec', body: 'old body' })
  })
})

describe('proposalEdits', () => {
  it('is null when nothing changed', () => {
    for (const [kind, payload] of [['enrich_project', enrich], ['create_issues', issues], ['new_project', project], ['discard', discard]] as const) {
      expect(proposalEdits(kind, payload, proposalDraft(kind, payload))).toBeNull()
    }
  })

  it('sends only the changed top-level fields', () => {
    const draft = proposalDraft('new_project', project) as { pitch: string }
    draft.pitch = 'A better pitch'
    expect(proposalEdits('new_project', project, draft)).toEqual({ pitch: 'A better pitch' })
  })

  it('sends the whole documents list when one document changed', () => {
    const draft = proposalDraft('enrich_project', enrich) as { documents: { body: string }[] }
    draft.documents[0]!.body = 'new body'
    expect(proposalEdits('enrich_project', enrich, draft)).toEqual({
      documents: [
        { documentId: 'd1', title: 'Spec', kind: 'spec', body: 'new body' },
        { documentId: null, title: 'Notes', kind: 'note', body: 'fresh' }
      ]
    })
  })

  it('sends the issues left after one was removed', () => {
    const draft = proposalDraft('create_issues', issues) as { issues: unknown[] }
    draft.issues.pop()
    expect(proposalEdits('create_issues', issues, draft)).toEqual({ issues: [{ title: 'One', description: 'a' }] })
  })

  it('sends a changed discard reason', () => {
    expect(proposalEdits('discard', discard, { reason: 'Later' })).toEqual({ reason: 'Later' })
  })
})
