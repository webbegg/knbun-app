import { describe, expect, it } from 'vitest'
import { revisionOrigin } from './revision-origin'

describe('revisionOrigin', () => {
  it('labels a revision that carries an idea and links to it', () => {
    expect(revisionOrigin('acme', { id: 'i1', title: 'Try a garden' })).toEqual({ label: 'from idea Try a garden', to: '/acme/ideas?idea=i1' })
  })

  it('is null for a person\'s own edit', () => {
    expect(revisionOrigin('acme', null)).toBeNull()
  })

  it('encodes the idea id in the link', () => {
    expect(revisionOrigin('acme', { id: 'a b', title: 'T' })?.to).toBe('/acme/ideas?idea=a%20b')
  })
})
