// How a team's issues are shown: layout, grouping, ordering, filters and visible properties.
// Pure functions over plain data so the rules are unit-tested without Vue.
import { Option, Schema } from 'effect'
import { compareIssues } from '#layers/issues/shared/domain'
import type { UpdateIssueInput } from '#layers/issues/shared/domain'
import type { Issue } from '#layers/issues/shared/types'
import type { Label, Member, Project, TeamWithStates } from '#layers/workspace/shared/types'
import { propertyOptions, propertyPatch, propertyValue } from './properties'
import type { IssueOptionKind } from './properties'

export const LAYOUTS = ['list', 'board'] as const
export const GROUPINGS = ['state', 'priority', 'assignee', 'project', 'label', 'none'] as const
export const ORDERINGS = ['priority', 'created', 'updated', 'title'] as const
export const DISPLAY_PROPERTIES = ['priority', 'identifier', 'state', 'labels', 'project', 'assignee', 'created'] as const

export type ViewLayout = typeof LAYOUTS[number]
export type ViewGrouping = typeof GROUPINGS[number]
export type ViewOrdering = typeof ORDERINGS[number]
export type DisplayProperty = typeof DISPLAY_PROPERTIES[number]

/** Empty array = no filter on that field. Values OR within a field; fields AND together. */
export interface IssueFilters {
  state: string[]
  priority: number[]
  assignee: (string | null)[]
  /** Issues with any of these labels; null = issues with none. */
  label: (string | null)[]
  /** null = issues in no project. */
  project: (string | null)[]
  /**
   * Filters other layers add (`registerIssueFilter`, e.g. readiness), by their id: the values
   * chosen, ORed. The layer's matcher decides; one whose layer is gone is ignored.
   */
  extra: Record<string, string[]>
}
export type FilterField = Exclude<keyof IssueFilters, 'extra'>

/** Whether the issue has `value` for another layer's filter. */
export type ExtraMatcher = (issueId: string, value: string) => boolean

export const NO_FILTERS: IssueFilters = { state: [], priority: [], assignee: [], label: [], project: [], extra: {} }

/** Bumped when a stored view needs upgrading. Each version added a display property. */
const VIEW_VERSION = 3
const ADDED_IN: { version: number, property: DisplayProperty }[] = [
  { version: 2, property: 'labels' },
  { version: 3, property: 'project' }
]

export interface ViewOptions {
  version: number
  layout: ViewLayout
  grouping: ViewGrouping
  ordering: ViewOrdering
  showEmptyGroups: boolean
  showCompleted: boolean
  properties: DisplayProperty[]
  filters: IssueFilters
}

export const DEFAULT_VIEW: ViewOptions = {
  version: VIEW_VERSION,
  layout: 'list',
  grouping: 'state',
  ordering: 'priority',
  showEmptyGroups: false,
  showCompleted: true,
  properties: [...DISPLAY_PROPERTIES],
  filters: NO_FILTERS
}

/**
 * Reads one stored field with `schema`, or `fallback()` when it is missing or not valid.
 * Fields are read one by one (not as one struct) so one bad value never resets another.
 */
function field<T>(schema: Schema.Decoder<T>, fallback: () => T) {
  const decode = Schema.decodeUnknownOption(schema)
  return (value: unknown): T => Option.getOrElse(decode(value), fallback)
}
const id = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(64))
const ids = (max: number) => Schema.mutable(Schema.Array(Schema.NullOr(id)).check(Schema.isMaxLength(max)))
const readView = {
  layout: field(Schema.Literals(LAYOUTS), () => DEFAULT_VIEW.layout),
  grouping: field(Schema.Literals(GROUPINGS), () => DEFAULT_VIEW.grouping),
  ordering: field(Schema.Literals(ORDERINGS), () => DEFAULT_VIEW.ordering),
  showEmptyGroups: field(Schema.Boolean, () => DEFAULT_VIEW.showEmptyGroups),
  showCompleted: field(Schema.Boolean, () => DEFAULT_VIEW.showCompleted),
  properties: field(Schema.mutable(Schema.Array(Schema.Literals(DISPLAY_PROPERTIES)).check(Schema.isMaxLength(DISPLAY_PROPERTIES.length))), () => [...DEFAULT_VIEW.properties])
}
const readFilters = {
  state: field(Schema.mutable(Schema.Array(id).check(Schema.isMaxLength(50))), () => []),
  priority: field(Schema.mutable(Schema.Array(Schema.Number.check(Schema.isInt(), Schema.isBetween({ minimum: 0, maximum: 4 }))).check(Schema.isMaxLength(5))), () => []),
  assignee: field(ids(200), () => []),
  label: field(ids(200), () => []),
  project: field(ids(200), () => [])
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

const EXTRA_FILTERS_MAX = 10
const extraValues = field(Schema.mutable(Schema.Array(id).check(Schema.isMaxLength(20))), () => [])

/** Other layers' stored filters: each a non-empty id with a list of short strings; anything else is dropped. */
function readExtra(raw: unknown): Record<string, string[]> {
  if (!isRecord(raw)) {
    return {}
  }
  const extra: Record<string, string[]> = {}
  for (const [key, value] of Object.entries(raw).slice(0, EXTRA_FILTERS_MAX)) {
    if (key.length === 0 || key.length > 64 || !Array.isArray(value)) {
      continue
    }
    const values = extraValues(value)
    if (values.length === value.length) {
      extra[key] = values
    }
  }
  return extra
}

/** Reads stored options (e.g. from localStorage), keeping what's valid and defaulting the rest. */
export function parseViewOptions(raw: unknown): ViewOptions {
  const input = isRecord(raw) ? raw : {}
  const filters = isRecord(input.filters) ? input.filters : {}
  const view: ViewOptions = {
    version: VIEW_VERSION,
    layout: readView.layout(input.layout),
    grouping: readView.grouping(input.grouping),
    ordering: readView.ordering(input.ordering),
    showEmptyGroups: readView.showEmptyGroups(input.showEmptyGroups),
    showCompleted: readView.showCompleted(input.showCompleted),
    properties: readView.properties(input.properties),
    filters: {
      state: readFilters.state(filters.state),
      priority: readFilters.priority(filters.priority),
      assignee: readFilters.assignee(filters.assignee),
      label: readFilters.label(filters.label),
      project: readFilters.project(filters.project),
      extra: readExtra(filters.extra)
    }
  }
  // Views saved before a property existed show it, like new views do (version 1 had none).
  const saved = typeof input.version === 'number' ? input.version : Object.keys(input).length > 0 ? 1 : VIEW_VERSION
  for (const { version, property } of ADDED_IN) {
    if (saved < version && !view.properties.includes(property)) {
      view.properties = [...view.properties, property]
    }
  }
  return view
}

const COMPLETED_TYPES = new Set(['completed', 'canceled'])

/** `matchers`: other layers' filters by id; a chosen filter without one is ignored. */
export function filterIssues(issues: readonly Issue[], view: ViewOptions, team: TeamWithStates, matchers: Readonly<Record<string, ExtraMatcher>> = {}): Issue[] {
  const hidden = view.showCompleted
    ? new Set<string>()
    : new Set(team.states.filter(s => COMPLETED_TYPES.has(s.type)).map(s => s.id))
  const { state, priority, assignee, label, project, extra } = view.filters
  const extras = Object.entries(extra).flatMap(([key, values]) => {
    const matches = matchers[key]
    return values.length > 0 && matches ? [{ values, matches }] : []
  })
  return issues.filter(issue =>
    !hidden.has(issue.stateId)
    && extras.every(({ values, matches }) => values.some(value => matches(issue.id, value)))
    && (state.length === 0 || state.includes(issue.stateId))
    && (priority.length === 0 || priority.includes(issue.priority))
    && (assignee.length === 0 || assignee.includes(issue.assigneeId))
    && (label.length === 0 || (issue.labelIds.length === 0 ? label.includes(null) : issue.labelIds.some(l => label.includes(l))))
    && (project.length === 0 || project.includes(issue.projectId))
  )
}

const COMPARE: Record<ViewOrdering, (a: Issue, b: Issue) => number> = {
  priority: compareIssues,
  created: (a, b) => b.createdAt - a.createdAt,
  updated: (a, b) => b.updatedAt - a.updatedAt,
  title: (a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base' })
}

export function sortIssues(issues: readonly Issue[], ordering: ViewOrdering): Issue[] {
  return [...issues].sort(COMPARE[ordering])
}

export interface IssueGroup {
  key: string
  label: string
  /** The property the group stands for; null with grouping "none". */
  kind: IssueOptionKind | null
  /** The group's property value: what a dropped issue is set to. */
  value: string | number | null
  /** A value with no current option (a deleted status, a member who left): no drops or creates. */
  stale: boolean
  issues: Issue[]
}

/** The group values an issue belongs under: one, or with labels one per label (none: the null group). */
function groupValues(issue: Issue, kind: IssueOptionKind): (string | number | null)[] {
  if (kind === 'label') {
    return issue.labelIds.length > 0 ? issue.labelIds : [null]
  }
  return [propertyValue(issue, kind)]
}

/** Filtered issues → ordered groups. Every issue lands in one group, or with labels in one per label. */
export function buildGroups(
  issues: readonly Issue[],
  view: ViewOptions,
  team: TeamWithStates,
  members: readonly Member[],
  labels: readonly Label[] = [],
  projects: readonly Project[] = [],
  matchers: Readonly<Record<string, ExtraMatcher>> = {}
): IssueGroup[] {
  const visible = sortIssues(filterIssues(issues, view, team, matchers), view.ordering)
  if (view.grouping === 'none') {
    return [{ key: 'all', label: 'All issues', kind: null, value: null, stale: false, issues: visible }]
  }

  const kind = view.grouping
  const groups = new Map<string | number | null, IssueGroup>()
  for (const option of propertyOptions(kind, team, members, labels, projects)) {
    groups.set(option.value, { key: String(option.value), label: option.label, kind, value: option.value, stale: false, issues: [] })
  }
  for (const issue of visible) {
    for (const value of groupValues(issue, kind)) {
      let group = groups.get(value)
      if (!group) {
        group = { key: `unknown-${String(value)}`, label: 'Unknown', kind, value, stale: true, issues: [] }
        groups.set(value, group)
      }
      group.issues.push(issue)
    }
  }

  const hiddenStates = kind === 'state' && !view.showCompleted
    ? new Set(team.states.filter(s => COMPLETED_TYPES.has(s.type)).map(s => s.id))
    : new Set<string>()
  return [...groups.values()].filter(g =>
    g.issues.length > 0 || (view.showEmptyGroups && !hiddenStates.has(String(g.value)))
  )
}

/** What an issue created in a group starts with; null when the view isn't grouped by a property. */
export function dropPatch(grouping: ViewGrouping, value: string | number | null): UpdateIssueInput | null {
  if (grouping === 'label') {
    return { labelIds: value === null ? [] : [String(value)] }
  }
  return grouping === 'none' ? null : propertyPatch(grouping, value)
}

/**
 * The change moving an issue from one group to another makes, or null if none.
 * With labels, it trades the label of the group it left for the one it joined;
 * "No labels" takes them all off.
 */
export function movePatch(grouping: ViewGrouping, issue: Issue, from: string | number | null, to: string | number | null): UpdateIssueInput | null {
  if (grouping === 'none') {
    return null
  }
  if (grouping === 'label') {
    if (from === to) {
      return null
    }
    if (to === null) {
      return issue.labelIds.length > 0 ? { labelIds: [] } : null
    }
    const kept = issue.labelIds.filter(id => id !== from)
    const labelIds = kept.includes(String(to)) ? kept : [...kept, String(to)]
    const same = labelIds.length === issue.labelIds.length && labelIds.every(id => issue.labelIds.includes(id))
    return same ? null : { labelIds }
  }
  return propertyValue(issue, grouping) === to ? null : propertyPatch(grouping, to)
}

/**
 * Focus movement on a grid of columns (a board, or a list as one column).
 * `dy` moves within the column; `dx` jumps to the nearest non-empty column, same row or its last.
 */
export function stepFocus2D(columns: readonly (readonly string[])[], current: string | null, dx: number, dy: number): string | null {
  const col = current ? columns.findIndex(c => c.includes(current)) : -1
  if (col === -1) {
    return columns.find(c => c.length > 0)?.[0] ?? null
  }
  const row = columns[col]!.indexOf(current!)
  if (dx !== 0) {
    for (let next = col + Math.sign(dx); next >= 0 && next < columns.length; next += Math.sign(dx)) {
      const target = columns[next]!
      if (target.length > 0) {
        return target[Math.min(row, target.length - 1)]!
      }
    }
    return current
  }
  const column = columns[col]!
  return column[Math.min(column.length - 1, Math.max(0, row + dy))]!
}

export function activeFilterCount(filters: IssueFilters): number {
  const { extra, ...core } = filters
  return [...Object.values(core), ...Object.values(extra)].filter(values => values.length > 0).length
}

/** Toggles one value of another layer's filter. */
export function toggleExtraFilter(filters: IssueFilters, key: string, value: string): IssueFilters {
  const current = filters.extra[key] ?? []
  const next = current.includes(value) ? current.filter(v => v !== value) : [...current, value]
  return { ...filters, extra: { ...filters.extra, [key]: next } }
}

export function toggleFilterValue<F extends FilterField>(filters: IssueFilters, field: F, value: IssueFilters[F][number]): IssueFilters {
  const current = filters[field] as IssueFilters[F][number][]
  const next = current.includes(value) ? current.filter(v => v !== value) : [...current, value]
  return { ...filters, [field]: next }
}
