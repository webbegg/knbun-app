import { describe, expect, it } from 'vitest'
import { effectiveGuidance, likePattern, SNIPPET_MAX, snippetAround } from './domain'

describe('effectiveGuidance', () => {
  it('lists workspace guidance, then the project\'s, each by title, and leaves other kinds out', () => {
    const workspace = [
      { id: 'w2', title: 'Style', kind: 'guidance' as const },
      { id: 'w1', title: 'Security', kind: 'guidance' as const },
      { id: 'n', title: 'Notes', kind: 'note' as const }
    ]
    const project = [
      { id: 'p1', title: 'Testing', kind: 'guidance' as const },
      { id: 's', title: 'Spec', kind: 'spec' as const }
    ]

    expect(effectiveGuidance(workspace, project)).toEqual([
      { id: 'w1', title: 'Security', origin: 'workspace' },
      { id: 'w2', title: 'Style', origin: 'workspace' },
      { id: 'p1', title: 'Testing', origin: 'project' }
    ])
    expect(effectiveGuidance([], [])).toEqual([])
  })
})

describe('likePattern', () => {
  it('escapes the LIKE wildcards and the escape character', () => {
    expect(likePattern('50%_a\\b')).toBe('%50\\%\\_a\\\\b%')
  })
})

describe('snippetAround', () => {
  it('returns a short body whole', () => {
    expect(snippetAround('Short body', 'body')).toBe('Short body')
  })

  it('cuts a long body around the first match, case-insensitively', () => {
    const body = `${'a'.repeat(500)}Needle${'b'.repeat(500)}`

    const snippet = snippetAround(body, 'needle')

    expect(snippet).toHaveLength(SNIPPET_MAX)
    expect(snippet).toContain('Needle')
  })

  it('starts at the beginning when only the title matched, and stays inside the body at its end', () => {
    const body = 'x'.repeat(300)

    expect(snippetAround(body, 'title')).toBe('x'.repeat(SNIPPET_MAX))
    expect(snippetAround(`${'x'.repeat(300)}end`, 'end')).toBe(`${'x'.repeat(SNIPPET_MAX - 3)}end`)
  })
})
