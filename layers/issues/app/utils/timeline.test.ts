import { describe, expect, it } from 'vitest'
import { describeActivity, formatRelativeTime, subIssueProgress } from './timeline'

const MIN = 60_000
const now = Date.UTC(2026, 11, 10, 12)

describe('formatRelativeTime', () => {
  it.each([
    [now - 10_000, 'just now'],
    [now - 5 * MIN, '5 min ago'],
    [now - 60 * MIN, '1 hour ago'],
    [now - 3 * 60 * MIN, '3 hours ago'],
    [now - 24 * 60 * MIN, 'yesterday'],
    [now - 3 * 24 * 60 * MIN, '3 days ago'],
    [Date.UTC(2026, 9, 2, 12), 'Oct 2'],
    [Date.UTC(2025, 9, 2, 12), 'Oct 2, 2025']
  ])('formats %i', (time, expected) => {
    expect(formatRelativeTime(time, now)).toBe(expected)
  })
})

describe('describeActivity', () => {
  const lookup = {
    stateName: (id: string) => ({ s1: 'Backlog', s2: 'Todo' })[id],
    memberName: (id: string) => ({ u1: 'Ana' })[id],
    issueIdentifier: (id: string) => ({ i1: 'AR-1' })[id],
    labelName: (id: string) => ({ l1: 'Bug' })[id],
    projectName: (id: string) => ({ p1: 'Launch' })[id],
    milestoneName: (id: string) => ({ m1: 'Alpha' })[id]
  }
  const entry = (field: 'title' | 'state' | 'priority' | 'assignee' | 'parent' | 'label' | 'project' | 'milestone', from: string | null, to: string | null) =>
    ({ field, from, to })

  it.each([
    [entry('state', 's1', 's2'), 'changed status from Backlog to Todo'],
    [entry('priority', '0', '1'), 'set priority to Urgent'],
    [entry('priority', '1', '0'), 'removed priority'],
    [entry('assignee', null, 'u1'), 'assigned the issue to Ana'],
    [entry('assignee', 'u1', null), 'removed the assignee'],
    [entry('title', 'Old', 'New'), 'renamed the issue to “New”'],
    [entry('parent', null, 'i1'), 'made this a sub-issue of AR-1'],
    [entry('parent', 'i1', null), 'removed the parent issue'],
    [entry('state', 'gone', 's2'), 'changed status from a deleted status to Todo'],
    [entry('label', null, 'l1'), 'added the label Bug'],
    [entry('label', 'l1', null), 'removed the label Bug'],
    [entry('label', null, 'gone'), 'added a deleted label'],
    [entry('project', null, 'p1'), 'moved the issue to the project Launch'],
    [entry('project', 'p1', null), 'removed the issue from the project Launch'],
    [entry('project', 'p1', 'gone'), 'moved the issue to a deleted project'],
    [entry('milestone', null, 'm1'), 'moved the issue to the milestone Alpha'],
    [entry('milestone', 'm1', null), 'removed the issue from the milestone Alpha'],
    [entry('milestone', 'gone', null), 'removed the issue from a deleted milestone']
  ])('%j', (change, expected) => {
    expect(describeActivity(change, lookup)).toBe(expected)
  })
})

describe('subIssueProgress', () => {
  const states = [
    { id: 'b', type: 'backlog' as const },
    { id: 'd', type: 'completed' as const },
    { id: 'x', type: 'canceled' as const }
  ]

  it('counts completed and canceled sub-issues as done', () => {
    expect(subIssueProgress([{ stateId: 'b' }, { stateId: 'd' }, { stateId: 'x' }], states)).toEqual({ done: 2, total: 3 })
  })
})
