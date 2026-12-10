import { describe, expect, it } from 'vitest'
import { compareIssues, createIssueSchema, groupIssuesByState, issueIdentifier, parseIssueIdentifier, updateIssueSchema } from './domain'

const issue = (id: string, priority: number, createdAt: number, stateId = 's1') => ({ id, priority, createdAt, stateId })

describe('issue identifiers', () => {
  it('joins the team key and number', () => {
    expect(issueIdentifier('ENG', 42)).toBe('ENG-42')
  })

  it('parses identifiers case-insensitively', () => {
    expect(parseIssueIdentifier('eng-42')).toEqual({ teamKey: 'ENG', number: 42 })
  })

  it.each(['ENG', 'ENG-', 'ENG-0', 'ENG-x', '-4', 'ENG-1-2', 'ENG-01', `ENG-${'9'.repeat(400)}`, 'ENG-10000000000'])('rejects %j', (value) => {
    expect(parseIssueIdentifier(value)).toBeNull()
  })
})

describe('compareIssues', () => {
  it('orders urgent → low, then no priority, newest first within a priority', () => {
    const sorted = [
      issue('none', 0, 5),
      issue('low', 4, 1),
      issue('urgent-old', 1, 1),
      issue('high', 2, 1),
      issue('urgent-new', 1, 9)
    ].sort(compareIssues)

    expect(sorted.map(i => i.id)).toEqual(['urgent-new', 'urgent-old', 'high', 'low', 'none'])
  })
})

describe('groupIssuesByState', () => {
  const states = [{ id: 's1', name: 'Todo' }, { id: 's2', name: 'Done' }]

  it('returns one sorted group per state, in workflow order, including empty ones', () => {
    const groups = groupIssuesByState(states, [issue('a', 3, 1, 's2'), issue('b', 1, 1, 's2')])

    expect(groups.map(g => [g.state.id, g.issues.map(i => i.id)])).toEqual([['s1', []], ['s2', ['b', 'a']]])
  })

  it('drops issues whose state is unknown', () => {
    expect(groupIssuesByState(states, [issue('x', 0, 1, 'gone')]).flatMap(g => g.issues)).toEqual([])
  })
})

describe('createIssueSchema', () => {
  it('trims the title and defaults priority to none', () => {
    expect(createIssueSchema.parse({ title: '  Fix login  ' })).toMatchObject({ title: 'Fix login', priority: 0 })
  })

  it.each([
    { title: '   ' },
    { title: 'x'.repeat(256) },
    { title: 'ok', priority: 5 },
    { title: 'ok', priority: 1.5 },
    { title: 'ok', description: 'x'.repeat(10_001) }
  ])('rejects %j', (input) => {
    expect(createIssueSchema.safeParse(input).success).toBe(false)
  })
})

describe('updateIssueSchema', () => {
  it('accepts setting and clearing the parent', () => {
    expect(updateIssueSchema.parse({ parentId: 'p1' })).toEqual({ parentId: 'p1' })
    expect(updateIssueSchema.parse({ parentId: null })).toEqual({ parentId: null })
    expect(createIssueSchema.parse({ title: 'x', parentId: 'p1' })).toMatchObject({ parentId: 'p1' })
  })

  it('accepts a single property and unassigning', () => {
    expect(updateIssueSchema.parse({ assigneeId: null })).toEqual({ assigneeId: null })
  })

  it('rejects an empty patch and unknown keys only', () => {
    expect(updateIssueSchema.safeParse({}).success).toBe(false)
    expect(updateIssueSchema.parse({ priority: 2, teamId: 'x' })).toEqual({ priority: 2 })
  })
})
