import { describe, expect, it } from 'vitest'
import type { Issue } from '#layers/issues/shared/types'
import { labelsOnAll, labelsOnSome, propertyOptions, propertyPatch, propertyValue, toggleLabelPatches } from './properties'

const team = {
  id: 't', name: 'Eng', key: 'ENG', archived: false, memberIds: ['ana'],
  states: [{ id: 's1', name: 'Todo', type: 'unstarted' as const, color: '#fff', position: 0 }]
}
const members = [{ id: 'ana', name: 'Ana', kind: 'human' as const }, { id: 'bob', name: 'Bob', kind: 'human' as const }]

describe('propertyOptions', () => {
  it('offers the team states in workflow order', () => {
    expect(propertyOptions('state', team, members).map(o => o.value)).toEqual(['s1'])
  })

  it('offers "no priority" first, then urgent → low', () => {
    expect(propertyOptions('priority', team, members).map(o => o.value)).toEqual([0, 1, 2, 3, 4])
  })

  it('offers unassigning plus team members only', () => {
    expect(propertyOptions('assignee', team, members).map(o => o.value)).toEqual([null, 'ana'])
  })

  it('offers "no labels" then the workspace labels, for filters and groups', () => {
    const labels = [{ id: 'bug', name: 'Bug', color: '#f00' }]
    expect(propertyOptions('label', team, members, labels).map(o => [o.value, o.label])).toEqual([[null, 'No labels'], ['bug', 'Bug']])
  })

  it('offers "no project" then the workspace projects, set like any single property', () => {
    const projects = [{ id: 'p1', name: 'Launch', status: 'started' as const, leadId: null, targetDate: null, repoUrl: null }]
    expect(propertyOptions('project', team, members, [], projects).map(o => [o.value, o.label])).toEqual([[null, 'No project'], ['p1', 'Launch']])
    expect(propertyPatch('project', 'p1')).toEqual({ projectId: 'p1' })
    expect(propertyValue({ projectId: 'p1' } as Issue, 'project')).toBe('p1')
  })
})

describe('labelsOnAll and labelsOnSome', () => {
  it('split the labels into those every issue has and those only some have', () => {
    const issues = [{ labelIds: ['bug', 'ui'] }, { labelIds: ['ui', 'api'] }] as Issue[]
    expect(labelsOnAll(issues)).toEqual(['ui'])
    expect(labelsOnSome(issues)).toEqual(['bug', 'api'])
    expect(labelsOnAll([])).toEqual([])
  })
})

describe('toggleLabelPatches', () => {
  const a = { id: 'a', labelIds: ['bug'] } as Issue
  const b = { id: 'b', labelIds: [] as string[] } as Issue

  it('adds the label to the issues missing it while any is', () => {
    expect(toggleLabelPatches([a, b], 'bug')).toEqual([{ issue: b, patch: { labelIds: ['bug'] } }])
  })

  it('takes it off all of them once they all have it', () => {
    expect(toggleLabelPatches([a], 'bug')).toEqual([{ issue: a, patch: { labelIds: [] } }])
  })
})

describe('property values and patches', () => {
  const issue = { stateId: 's1', priority: 2, assigneeId: null } as Issue

  it('reads and writes the matching field', () => {
    expect(propertyValue(issue, 'priority')).toBe(2)
    expect(propertyPatch('assignee', 'ana')).toEqual({ assigneeId: 'ana' })
    expect(propertyPatch('state', 's1')).toEqual({ stateId: 's1' })
  })
})
