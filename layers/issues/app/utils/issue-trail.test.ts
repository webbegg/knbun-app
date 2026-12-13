import { describe, expect, it } from 'vitest'
import { issueTrail } from './issue-trail'

const team = { key: 'ACM', name: 'Acme' }
const issue = (id: string, identifier: string, parentId: string | null, projectId: string | null = null) =>
  ({ id, identifier, title: `Title ${identifier}`, parentId, projectId })

describe('issueTrail', () => {
  it('traces team, project, every parent and the issue', () => {
    const teamIssues = [issue('a', 'ACM-1', null), issue('b', 'ACM-5', 'a')]
    const trail = issueTrail({
      slug: 'acme',
      team,
      project: { id: 'p', name: 'Launch' },
      teamIssues,
      issue: issue('c', 'ACM-12', 'b', 'p')
    })
    expect(trail).toEqual([
      { label: 'Acme', to: '/acme/team/ACM' },
      { label: 'Launch', to: '/acme/project/p', title: 'Project Launch' },
      { label: 'ACM-1', to: '/acme/issue/ACM-1', title: 'ACM-1 Title ACM-1' },
      { label: 'ACM-5', to: '/acme/issue/ACM-5', title: 'ACM-5 Title ACM-5' },
      { label: 'ACM-12' }
    ])
  })

  it('is team and issue for a top-level issue outside any project', () => {
    expect(issueTrail({ slug: 'acme', team, teamIssues: [], issue: issue('c', 'ACM-12', null) }))
      .toEqual([{ label: 'Acme', to: '/acme/team/ACM' }, { label: 'ACM-12' }])
  })

  it('marks a deleted parent instead of hiding the cut', () => {
    const trail = issueTrail({ slug: 'acme', team, teamIssues: [issue('b', 'ACM-5', 'gone')], issue: issue('c', 'ACM-12', 'b') })
    expect(trail.map(c => c.label)).toEqual(['Acme', 'A deleted parent issue', 'ACM-5', 'ACM-12'])
    expect(trail[1]).toMatchObject({ cut: true })
  })

  it('shows no parents until the team list is in, rather than a false cut', () => {
    expect(issueTrail({ slug: 'acme', team, teamIssues: undefined, issue: issue('c', 'ACM-12', 'b') }).map(c => c.label))
      .toEqual(['Acme', 'ACM-12'])
  })
})
