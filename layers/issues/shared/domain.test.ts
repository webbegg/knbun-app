import { describe, expect, it } from 'vitest'
import { Exit, Schema } from 'effect'
import { compareIssues, CreateIssuePayload, groupIssuesByState, issueIdentifier, parseIssueIdentifier, UpdateIssuePayload, withoutUndefined } from './domain'

const parse = <S extends Schema.Decoder<unknown>>(schema: S) => Schema.decodeUnknownSync(schema)
const decodes = (schema: Schema.Decoder<unknown>, input: unknown) => Exit.isSuccess(Schema.decodeUnknownExit(schema)(input))
const createIssueSchema = { parse: parse(CreateIssuePayload) }
const updateIssueSchema = { parse: parse(UpdateIssuePayload) }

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
    expect(decodes(CreateIssuePayload, input)).toBe(false)
  })

  it('drops repeated labels before counting them', () => {
    expect(createIssueSchema.parse({ title: 'x', labelIds: ['a', 'a', 'b'] }).labelIds).toEqual(['a', 'b'])
    expect(decodes(CreateIssuePayload, { title: 'x', labelIds: Array.from({ length: 21 }, (_, i) => `l${i}`) })).toBe(false)
    expect(decodes(CreateIssuePayload, { title: 'x', labelIds: Array.from({ length: 40 }, () => 'same') })).toBe(true)
  })

  // MCP tools pass objects whose unset fields are undefined, as zod's .optional() allowed:
  // their callers drop those keys first.
  it('accepts undefined for an optional field once withoutUndefined drops it', () => {
    expect(createIssueSchema.parse(withoutUndefined({ title: 'x', description: undefined, priority: undefined }))).toMatchObject({ title: 'x', priority: 0 })
  })

  it.each(['description', 'stateId', 'priority', 'labelIds'])('refuses null for %s, which is not nullable', (field) => {
    expect(decodes(CreateIssuePayload, { title: 'x', [field]: null })).toBe(false)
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
    expect(decodes(UpdateIssuePayload, {})).toBe(false)
    expect(decodes(UpdateIssuePayload, withoutUndefined({ title: undefined }))).toBe(false)
    expect(decodes(UpdateIssuePayload, { title: null })).toBe(false)
    expect(updateIssueSchema.parse({ priority: 2, teamId: 'x' })).toEqual({ priority: 2 })
  })
})
