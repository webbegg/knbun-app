import { describe, expect, it } from 'vitest'
import type { Issue } from '#layers/issues/shared/types'
import type { TeamWithStates } from '#layers/workspace/shared/types'
import {
  DEFAULT_VIEW,
  NO_FILTERS,
  activeFilterCount,
  buildGroups,
  dropPatch,
  filterIssues,
  movePatch,
  parseViewOptions,
  sortIssues,
  stepFocus2D,
  toggleExtraFilter,
  toggleFilterValue
} from './view'

const team: TeamWithStates = {
  id: 't',
  name: 'Eng',
  key: 'ENG',
  archived: false,
  memberIds: ['ana', 'bob'],
  states: [
    { id: 'todo', name: 'Todo', type: 'unstarted', color: '#fff', position: 0 },
    { id: 'doing', name: 'In Progress', type: 'started', color: '#fff', position: 1 },
    { id: 'done', name: 'Done', type: 'completed', color: '#fff', position: 2 },
    { id: 'gone', name: 'Canceled', type: 'canceled', color: '#fff', position: 3 }
  ]
}
const members = [{ id: 'ana', name: 'Ana', kind: 'human' as const }, { id: 'bob', name: 'Bob', kind: 'human' as const }]

let seq = 0
function issue(patch: Partial<Issue> = {}): Issue {
  seq++
  return {
    id: `i${seq}`,
    teamId: 't',
    number: seq,
    identifier: `ENG-${seq}`,
    title: `Issue ${seq}`,
    description: '',
    stateId: 'todo',
    priority: 0,
    assigneeId: null,
    parentId: null,
    labelIds: [],
    projectId: null,
    milestoneId: null,
    creatorId: 'ana',
    createdAt: seq,
    updatedAt: seq,
    deletedAt: null,
    deletedBy: null,
    ...patch
  }
}

describe('parseViewOptions', () => {
  it('falls back to the defaults for anything missing or malformed', () => {
    expect(parseViewOptions(undefined)).toEqual(DEFAULT_VIEW)
    expect(parseViewOptions('nonsense')).toEqual(DEFAULT_VIEW)
    expect(parseViewOptions([])).toEqual(DEFAULT_VIEW)
    expect(parseViewOptions([{ layout: 'board' }])).toEqual(DEFAULT_VIEW)
    expect(parseViewOptions({ layout: 'board', grouping: 'bogus' })).toEqual({ ...DEFAULT_VIEW, layout: 'board' })
  })

  it('keeps valid stored options, filters included', () => {
    const stored = { ...DEFAULT_VIEW, layout: 'board', ordering: 'title', filters: { state: ['todo'], priority: [1], assignee: [null], label: ['bug', null], project: ['p1', null], extra: { readiness: ['needsInfo'] } } }
    expect(parseViewOptions(stored)).toEqual(stored)
  })

  it('shows labels in views saved before labels existed, but respects hiding them later', () => {
    const old = { layout: 'list', properties: ['priority', 'identifier'], filters: { state: [], priority: [], assignee: [] } }
    expect(parseViewOptions(old)).toMatchObject({ properties: ['priority', 'identifier', 'labels', 'project'], filters: { label: [], project: [] } })
    expect(parseViewOptions({ ...DEFAULT_VIEW, properties: ['priority'] }).properties).toEqual(['priority'])
  })

  it('shows the project in views saved before projects existed', () => {
    expect(parseViewOptions({ version: 2, properties: ['priority'] }).properties).toEqual(['priority', 'project'])
  })

  it('falls back field by field, filters included, and drops unknown keys', () => {
    expect(parseViewOptions({
      layout: 'board',
      showCompleted: 'yes',
      version: 99,
      extra: true,
      filters: { state: ['todo'], priority: [9], assignee: 'ana', label: [''], project: ['p1'] }
    })).toEqual({ ...DEFAULT_VIEW, layout: 'board', filters: { ...NO_FILTERS, state: ['todo'], project: ['p1'] } })
    expect(parseViewOptions({ filters: 'all' }).filters).toEqual(NO_FILTERS)
    expect(parseViewOptions({ filters: { state: Array.from({ length: 51 }, (_, i) => `s${i}`) } }).filters.state).toEqual([])
  })

  it.each([
    ['state', [null]],
    ['state', ['x'.repeat(65)]],
    ['priority', [1.5]],
    ['priority', [0, 1, 2, 3, 4, 0]],
    ['assignee', Array.from({ length: 201 }, (_, i) => `u${i}`)],
    ['label', [5]],
    ['project', ['']]
  ])('drops a filter on %s that is not valid: %j', (field, value) => {
    expect(parseViewOptions({ filters: { state: ['todo'], [field]: value } }).filters).toEqual({ ...NO_FILTERS, state: field === 'state' ? [] : ['todo'] })
  })

  it('drops too many display properties, and hands out arrays of its own', () => {
    expect(parseViewOptions({ properties: [...DEFAULT_VIEW.properties, 'priority'] }).properties).toEqual(DEFAULT_VIEW.properties)
    const view = parseViewOptions({})
    expect(view.properties).not.toBe(DEFAULT_VIEW.properties)
    view.filters.state.push('mutated')
    expect(NO_FILTERS.state).toEqual([])
  })

  it('drops unknown display properties', () => {
    expect(parseViewOptions({ properties: ['priority', 'hacked'] }).properties).toEqual(DEFAULT_VIEW.properties)
  })
})

describe('filterIssues', () => {
  const a = issue({ stateId: 'todo', priority: 1, assigneeId: 'ana' })
  const b = issue({ stateId: 'doing', priority: 2, assigneeId: null })
  const c = issue({ stateId: 'done', priority: 1, assigneeId: 'bob' })
  const all = [a, b, c]

  it('keeps everything with no filters and completed shown', () => {
    expect(filterIssues(all, DEFAULT_VIEW, team)).toEqual(all)
  })

  it('hides completed and canceled issues when asked', () => {
    expect(filterIssues(all, { ...DEFAULT_VIEW, showCompleted: false }, team)).toEqual([a, b])
  })

  it('ANDs fields and ORs values within a field, matching "no assignee"', () => {
    const view = { ...DEFAULT_VIEW, filters: { ...DEFAULT_VIEW.filters, priority: [1, 2], assignee: [null, 'bob'] } }
    expect(filterIssues(all, view, team)).toEqual([b, c])
  })

  it('matches issues with any of the chosen labels, or none at all', () => {
    const bug = issue({ labelIds: ['bug', 'ui'] })
    const ui = issue({ labelIds: ['ui'] })
    const bare = issue()
    const only = (label: (string | null)[]) => filterIssues([bug, ui, bare], { ...DEFAULT_VIEW, filters: { ...DEFAULT_VIEW.filters, label } }, team)

    expect(only(['bug'])).toEqual([bug])
    expect(only(['bug', 'ui'])).toEqual([bug, ui])
    expect(only([null])).toEqual([bare])
  })

  it('matches issues in any of the chosen projects, or in none', () => {
    const launch = issue({ projectId: 'launch' })
    const bare = issue()
    const only = (project: (string | null)[]) => filterIssues([launch, bare], { ...DEFAULT_VIEW, filters: { ...DEFAULT_VIEW.filters, project } }, team)

    expect(only(['launch'])).toEqual([launch])
    expect(only([null])).toEqual([bare])
  })
})

describe('sortIssues', () => {
  const urgentOld = issue({ priority: 1, createdAt: 1, updatedAt: 9, title: 'beta' })
  const none = issue({ priority: 0, createdAt: 5, updatedAt: 5, title: 'Alpha' })
  const urgentNew = issue({ priority: 1, createdAt: 3, updatedAt: 1, title: 'gamma' })

  it('orders by priority (no priority last), newest first within one', () => {
    expect(sortIssues([none, urgentOld, urgentNew], 'priority')).toEqual([urgentNew, urgentOld, none])
  })

  it('orders by created, updated (newest first) or title (case-insensitive)', () => {
    expect(sortIssues([urgentOld, none, urgentNew], 'created')).toEqual([none, urgentNew, urgentOld])
    expect(sortIssues([urgentOld, none, urgentNew], 'updated')).toEqual([urgentOld, none, urgentNew])
    expect(sortIssues([urgentOld, none, urgentNew], 'title')).toEqual([none, urgentOld, urgentNew])
  })

  it('does not mutate its input', () => {
    const input = [none, urgentOld]
    sortIssues(input, 'priority')
    expect(input).toEqual([none, urgentOld])
  })
})

describe('buildGroups', () => {
  const a = issue({ stateId: 'doing', priority: 3, assigneeId: 'bob' })
  const b = issue({ stateId: 'todo', priority: 1, assigneeId: null })

  it('groups by status in workflow order, hiding empty groups unless asked', () => {
    expect(buildGroups([a, b], DEFAULT_VIEW, team, members).map(g => g.key)).toEqual(['todo', 'doing'])
    const all = buildGroups([a, b], { ...DEFAULT_VIEW, showEmptyGroups: true }, team, members)
    expect(all.map(g => [g.label, g.issues.length])).toEqual([['Todo', 1], ['In Progress', 1], ['Done', 0], ['Canceled', 0]])
  })

  it('never shows the completed columns as empty groups when completed issues are hidden', () => {
    const view = { ...DEFAULT_VIEW, showEmptyGroups: true, showCompleted: false }
    expect(buildGroups([a, b], view, team, members).map(g => g.key)).toEqual(['todo', 'doing'])
  })

  it('groups by priority and assignee with the group value for drops', () => {
    const byPriority = buildGroups([a, b], { ...DEFAULT_VIEW, grouping: 'priority' }, team, members)
    expect(byPriority.map(g => [g.label, g.value])).toEqual([['Urgent', 1], ['Medium', 3]])
    const byAssignee = buildGroups([a, b], { ...DEFAULT_VIEW, grouping: 'assignee' }, team, members)
    expect(byAssignee.map(g => [g.label, g.value])).toEqual([['No assignee', null], ['Bob', 'bob']])
  })

  it('keeps issues whose value has no option (e.g. a removed member) in a trailing group', () => {
    const orphan = issue({ assigneeId: 'gone-user' })
    const groups = buildGroups([orphan], { ...DEFAULT_VIEW, grouping: 'assignee' }, team, members)
    expect(groups.map(g => [g.label, g.issues, g.stale])).toEqual([['Unknown', [orphan], true]])
  })

  it('marks groups for real options as not stale, so only they accept drops and creates', () => {
    expect(buildGroups([a, b], DEFAULT_VIEW, team, members).every(g => !g.stale)).toBe(true)
  })

  it('groups by label, an issue under each of its labels, by label name', () => {
    const labels = [{ id: 'bug', name: 'Bug', color: '#f00' }, { id: 'ui', name: 'UI', color: '#00f' }]
    const both = issue({ labelIds: ['bug', 'ui'] })
    const bare = issue()
    const groups = buildGroups([both, bare], { ...DEFAULT_VIEW, grouping: 'label' }, team, members, labels)

    expect(groups.map(g => [g.label, g.value, g.issues])).toEqual([['No labels', null, [bare]], ['Bug', 'bug', [both]], ['UI', 'ui', [both]]])
  })

  it('groups by project, "No project" first', () => {
    const projects = [{ id: 'launch', name: 'Launch', status: 'started' as const, leadId: null, targetDate: null, repoUrl: null }]
    const inLaunch = issue({ projectId: 'launch' })
    const bare = issue()
    const groups = buildGroups([inLaunch, bare], { ...DEFAULT_VIEW, grouping: 'project' }, team, members, [], projects)

    expect(groups.map(g => [g.label, g.value, g.issues])).toEqual([['No project', null, [bare]], ['Launch', 'launch', [inLaunch]]])
  })

  it('puts everything in one group with grouping "none", sorted', () => {
    const groups = buildGroups([a, b], { ...DEFAULT_VIEW, grouping: 'none' }, team, members)
    expect(groups).toHaveLength(1)
    expect(groups[0]!.issues).toEqual([b, a])
  })
})

describe('dropPatch', () => {
  it('turns a drop on a group into the property change', () => {
    expect(dropPatch('state', 'done')).toEqual({ stateId: 'done' })
    expect(dropPatch('priority', 2)).toEqual({ priority: 2 })
    expect(dropPatch('assignee', null)).toEqual({ assigneeId: null })
    expect(dropPatch('project', 'launch')).toEqual({ projectId: 'launch' })
  })

  it('has nothing to change without grouping', () => {
    expect(dropPatch('none', null)).toBeNull()
  })

  it('gives an issue created in a label group that label', () => {
    expect(dropPatch('label', 'bug')).toEqual({ labelIds: ['bug'] })
    expect(dropPatch('label', null)).toEqual({ labelIds: [] })
  })
})

describe('movePatch', () => {
  it('sets the column\'s value, or nothing if the issue already has it', () => {
    expect(movePatch('state', issue({ stateId: 'todo' }), 'todo', 'done')).toEqual({ stateId: 'done' })
    expect(movePatch('state', issue({ stateId: 'done' }), 'todo', 'done')).toBeNull()
  })

  it('swaps the label of the column it left for the one it joined', () => {
    const both = issue({ labelIds: ['bug', 'ui'] })

    expect(movePatch('label', issue({ labelIds: ['bug'] }), 'bug', 'ui')).toEqual({ labelIds: ['ui'] })
    expect(movePatch('label', both, 'bug', 'api')).toEqual({ labelIds: ['ui', 'api'] })
    expect(movePatch('label', both, 'bug', 'ui')).toEqual({ labelIds: ['ui'] })
    expect(movePatch('label', issue(), null, 'bug')).toEqual({ labelIds: ['bug'] })
    // "No labels" means none at all.
    expect(movePatch('label', both, 'bug', null)).toEqual({ labelIds: [] })
    expect(movePatch('label', both, 'bug', 'bug')).toBeNull()
  })
})

describe('stepFocus2D', () => {
  const columns = [['a1', 'a2', 'a3'], [], ['c1']]

  it('starts at the first issue', () => {
    expect(stepFocus2D(columns, null, 0, 1)).toBe('a1')
  })

  it('moves within a column, clamped', () => {
    expect(stepFocus2D(columns, 'a1', 0, 1)).toBe('a2')
    expect(stepFocus2D(columns, 'a3', 0, 1)).toBe('a3')
    expect(stepFocus2D(columns, 'a1', 0, -1)).toBe('a1')
  })

  it('moves across columns, skipping empty ones and clamping the row', () => {
    expect(stepFocus2D(columns, 'a3', 1, 0)).toBe('c1')
    expect(stepFocus2D(columns, 'c1', -1, 0)).toBe('a1')
    expect(stepFocus2D(columns, 'c1', 1, 0)).toBe('c1')
  })

  it('returns null when there is nothing to focus', () => {
    expect(stepFocus2D([[], []], null, 0, 1)).toBeNull()
  })
})

describe('filters other layers add (M5 S4)', () => {
  const held = issue({ id: 'held' })
  const ready = issue({ id: 'ready' })
  const unscored = issue({ id: 'unscored' })
  const verdicts: Record<string, string> = { held: 'needsInfo', ready: 'ready' }
  const readiness = (issueId: string, value: string) => value === 'unscored' ? verdicts[issueId] === undefined : verdicts[issueId] === value

  it('keeps the issues any chosen value matches, by the layer\'s own matcher, ANDed with the core fields', () => {
    const view = (values: string[]) => ({ ...DEFAULT_VIEW, filters: { ...NO_FILTERS, extra: { readiness: values } } })
    expect(filterIssues([held, ready, unscored], view(['needsInfo']), team, { readiness })).toEqual([held])
    expect(filterIssues([held, ready, unscored], view(['ready', 'unscored']), team, { readiness })).toEqual([ready, unscored])
    expect(filterIssues([held, ready, unscored], view([]), team, { readiness })).toEqual([held, ready, unscored])
  })

  it('ignores a stored filter whose layer gave no matcher (it was removed)', () => {
    const view = { ...DEFAULT_VIEW, filters: { ...NO_FILTERS, extra: { gone: ['x'] } } }
    expect(filterIssues([held, ready], view, team, {})).toEqual([held, ready])
  })

  it('stores them per layer id, dropping malformed entries one by one', () => {
    expect(parseViewOptions({ filters: { extra: { 'readiness': ['needsInfo'], 'bad': 'x', 'worse': [1], '': ['y'] } } }).filters.extra).toEqual({ readiness: ['needsInfo'] })
    expect(parseViewOptions({ filters: { extra: 'all' } }).filters.extra).toEqual({})
    expect(parseViewOptions({}).filters).toEqual(NO_FILTERS)
    expect(NO_FILTERS.extra).toEqual({})
  })

  it('counts and toggles them like the core fields', () => {
    const once = toggleExtraFilter(NO_FILTERS, 'readiness', 'needsInfo')
    expect(once.extra).toEqual({ readiness: ['needsInfo'] })
    expect(activeFilterCount({ ...once, state: ['a'] })).toBe(2)
    expect(toggleExtraFilter(once, 'readiness', 'needsInfo').extra).toEqual({ readiness: [] })
    expect(activeFilterCount(toggleExtraFilter(once, 'readiness', 'needsInfo'))).toBe(0)
  })
})

describe('filter helpers', () => {
  it('counts the fields with an active filter', () => {
    expect(activeFilterCount(DEFAULT_VIEW.filters)).toBe(0)
    expect(activeFilterCount({ ...DEFAULT_VIEW.filters, state: ['a', 'b'], assignee: [null] })).toBe(2)
  })

  it('toggles one value in one field without touching the others', () => {
    const once = toggleFilterValue(DEFAULT_VIEW.filters, 'assignee', null)
    expect(once).toEqual({ ...DEFAULT_VIEW.filters, assignee: [null] })
    expect(toggleFilterValue(once, 'assignee', null)).toEqual(DEFAULT_VIEW.filters)
  })
})
