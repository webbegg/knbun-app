import { describe, expect, it } from 'vitest'
import { Exit, Schema } from 'effect'
import { ancestorsOfIssue, buildTimeline, CommentPayload, createsParentCycle, issueChanges } from './detail'

const before = { title: 'Old', description: 'd', stateId: 's1', priority: 0, assigneeId: null, parentId: null, projectId: null, milestoneId: null, labelIds: ['bug'] }

describe('issueChanges', () => {
  it('records each label added or removed, and nothing for the same set reordered', () => {
    expect(issueChanges(before, { labelIds: ['ui'] })).toEqual([
      { field: 'label', from: null, to: 'ui' },
      { field: 'label', from: 'bug', to: null }
    ])
    expect(issueChanges({ ...before, labelIds: ['bug', 'ui'] }, { labelIds: ['ui', 'bug'] })).toEqual([])
  })

  it('lists only the tracked fields that actually change', () => {
    expect(issueChanges(before, { stateId: 's2', priority: 0, assigneeId: 'u1', description: 'new' })).toEqual([
      { field: 'state', from: 's1', to: 's2' },
      { field: 'assignee', from: null, to: 'u1' }
    ])
  })

  it('records title and parent changes with priority as text', () => {
    expect(issueChanges(before, { title: 'New', priority: 2, parentId: 'p1' })).toEqual([
      { field: 'title', from: 'Old', to: 'New' },
      { field: 'priority', from: '0', to: '2' },
      { field: 'parent', from: null, to: 'p1' }
    ])
  })

  it('records project moves', () => {
    expect(issueChanges(before, { projectId: 'p1' })).toEqual([{ field: 'project', from: null, to: 'p1' }])
    expect(issueChanges({ ...before, projectId: 'p1' }, { projectId: null })).toEqual([{ field: 'project', from: 'p1', to: null }])
    expect(issueChanges(before, { milestoneId: 'm1' })).toEqual([{ field: 'milestone', from: null, to: 'm1' }])
  })

  it('is empty when nothing changes', () => {
    expect(issueChanges(before, { stateId: 's1', title: 'Old' })).toEqual([])
  })
})

describe('createsParentCycle', () => {
  // a ← b ← c  (c's parent is b, b's parent is a)
  const parentOf = new Map<string, string | null>([['a', null], ['b', 'a'], ['c', 'b']])

  it('rejects the issue itself and its descendants as parent', () => {
    expect(createsParentCycle('a', 'a', parentOf)).toBe(true)
    expect(createsParentCycle('a', 'c', parentOf)).toBe(true)
    expect(createsParentCycle('b', 'c', parentOf)).toBe(true)
  })

  it('allows ancestors, siblings and clearing the parent', () => {
    expect(createsParentCycle('c', 'a', parentOf)).toBe(false)
    expect(createsParentCycle('a', null, parentOf)).toBe(false)
  })

  it('stops on a corrupt loop instead of spinning', () => {
    const loop = new Map<string, string | null>([['x', 'y'], ['y', 'x']])
    expect(createsParentCycle('z', 'x', loop)).toBe(true)
  })
})

describe('ancestorsOfIssue', () => {
  const issue = (id: string, parentId: string | null) => ({ id, parentId })
  // a ← b ← c
  const team = [issue('a', null), issue('b', 'a'), issue('c', 'b'), issue('d', null)]

  const ids = (path: { chain: { id: string }[], cut: boolean }) => ({ chain: path.chain.map(i => i.id), cut: path.cut })

  it('lists the parents from the top one down, without the issue itself', () => {
    expect(ids(ancestorsOfIssue(team, issue('c', 'b')))).toEqual({ chain: ['a', 'b'], cut: false })
    expect(ids(ancestorsOfIssue(team, issue('b', 'a')))).toEqual({ chain: ['a'], cut: false })
  })

  it('is empty for a top-level issue', () => {
    expect(ids(ancestorsOfIssue(team, issue('d', null)))).toEqual({ chain: [], cut: false })
  })

  it('starts from the issue itself, so one missing from the list (deleted) still has its parents', () => {
    expect(ids(ancestorsOfIssue(team, issue('deleted', 'b')))).toEqual({ chain: ['a', 'b'], cut: false })
  })

  it('says where the chain is cut by a parent missing from the list', () => {
    expect(ids(ancestorsOfIssue([issue('b', 'gone'), issue('c', 'b')], issue('c', 'b')))).toEqual({ chain: ['b'], cut: true })
    expect(ids(ancestorsOfIssue([], issue('c', 'gone')))).toEqual({ chain: [], cut: true })
  })

  it('stops on a corrupt loop instead of spinning', () => {
    expect(ids(ancestorsOfIssue([issue('x', 'y'), issue('y', 'x')], issue('z', 'x')))).toEqual({ chain: ['y', 'x'], cut: false })
  })
})

describe('CommentPayload', () => {
  it('trims the body', () => {
    expect(Schema.decodeUnknownSync(CommentPayload)({ body: '  hi  ' })).toEqual({ body: 'hi' })
  })

  it.each([{ body: '   ' }, { body: 'x'.repeat(10_001) }, {}])('rejects %j', (input) => {
    expect(Exit.isSuccess(Schema.decodeUnknownExit(CommentPayload)(input))).toBe(false)
  })
})

describe('buildTimeline', () => {
  it('starts with creation and interleaves activity and comments by time', () => {
    const timeline = buildTimeline(
      { creatorId: 'u1', createdAt: 1 },
      [{ id: 'a1', actorId: 'u1', field: 'state', from: 's1', to: 's2', createdAt: 3 }],
      [{ id: 'c1', authorId: 'u2', body: 'hi', createdAt: 2, updatedAt: 2 }]
    )

    expect(timeline.map(e => [e.kind, e.createdAt])).toEqual([['created', 1], ['comment', 2], ['activity', 3]])
  })
})
