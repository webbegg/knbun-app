import { describe, expect, it } from 'vitest'
import { docTrail } from './doc-trail'

const doc = (id: string, title: string, parentId: string | null, projectId: string | null = null) => ({ id, title, parentId, projectId })

describe('docTrail', () => {
  it('traces a project document through the project and every parent', () => {
    const scope = [doc('a', 'Spec', null, 'p'), doc('b', 'API', 'a', 'p')]
    expect(docTrail({ slug: 'acme', project: { id: 'p', name: 'Launch' }, scopeDocs: scope, doc: doc('c', 'Errors', 'b', 'p') })).toEqual([
      { label: 'Projects', to: '/acme/projects' },
      { label: 'Launch', to: '/acme/project/p' },
      { label: 'Spec', to: '/acme/doc/a' },
      { label: 'API', to: '/acme/doc/b' },
      { label: 'Errors' }
    ])
  })

  it('starts a workspace document at Documents', () => {
    expect(docTrail({ slug: 'acme', scopeDocs: [], doc: doc('c', 'Handbook', null) }))
      .toEqual([{ label: 'Documents', to: '/acme/docs' }, { label: 'Handbook' }])
  })

  it('shows no parents until the scope list is in', () => {
    expect(docTrail({ slug: 'acme', scopeDocs: undefined, doc: doc('c', 'Errors', 'b') }).map(c => c.label))
      .toEqual(['Documents', 'Errors'])
  })
})
