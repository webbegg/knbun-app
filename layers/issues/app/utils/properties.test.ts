import { describe, expect, it } from 'vitest'
import type { Issue } from '#layers/issues/shared/types'
import { propertyOptions, propertyPatch, propertyValue } from './properties'

const team = {
  id: 't', name: 'Eng', key: 'ENG', memberIds: ['ana'],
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
})

describe('property values and patches', () => {
  const issue = { stateId: 's1', priority: 2, assigneeId: null } as Issue

  it('reads and writes the matching field', () => {
    expect(propertyValue(issue, 'priority')).toBe(2)
    expect(propertyPatch('assignee', 'ana')).toEqual({ assigneeId: 'ana' })
    expect(propertyPatch('state', 's1')).toEqual({ stateId: 's1' })
  })
})
