// How a team's issues are shown: layout, grouping, ordering, filters and visible properties.
// Pure functions over plain data so the rules are unit-tested without Vue.
import { z } from 'zod'
import { compareIssues } from '#layers/issues/shared/domain'
import type { UpdateIssueInput } from '#layers/issues/shared/domain'
import type { Issue } from '#layers/issues/shared/types'
import type { Member, TeamWithStates } from '#layers/workspace/shared/types'
import { propertyOptions, propertyPatch, propertyValue } from './properties'
import type { IssuePropertyKind } from './properties'

export const LAYOUTS = ['list', 'board'] as const
export const GROUPINGS = ['state', 'priority', 'assignee', 'none'] as const
export const ORDERINGS = ['priority', 'created', 'updated', 'title'] as const
export const DISPLAY_PROPERTIES = ['priority', 'identifier', 'state', 'assignee', 'created'] as const

export type ViewLayout = typeof LAYOUTS[number]
export type ViewGrouping = typeof GROUPINGS[number]
export type ViewOrdering = typeof ORDERINGS[number]
export type DisplayProperty = typeof DISPLAY_PROPERTIES[number]

/** Empty array = no filter on that field. Values OR within a field; fields AND together. */
export interface IssueFilters {
  state: string[]
  priority: number[]
  assignee: (string | null)[]
}
export type FilterField = keyof IssueFilters

export interface ViewOptions {
  layout: ViewLayout
  grouping: ViewGrouping
  ordering: ViewOrdering
  showEmptyGroups: boolean
  showCompleted: boolean
  properties: DisplayProperty[]
  filters: IssueFilters
}

export const DEFAULT_VIEW: ViewOptions = {
  layout: 'list',
  grouping: 'state',
  ordering: 'priority',
  showEmptyGroups: false,
  showCompleted: true,
  properties: [...DISPLAY_PROPERTIES],
  filters: { state: [], priority: [], assignee: [] }
}

const id = z.string().min(1).max(64)
// Each field falls back on its own, so one bad value never resets the whole view.
const viewSchema = z.object({
  layout: z.enum(LAYOUTS).catch(DEFAULT_VIEW.layout),
  grouping: z.enum(GROUPINGS).catch(DEFAULT_VIEW.grouping),
  ordering: z.enum(ORDERINGS).catch(DEFAULT_VIEW.ordering),
  showEmptyGroups: z.boolean().catch(DEFAULT_VIEW.showEmptyGroups),
  showCompleted: z.boolean().catch(DEFAULT_VIEW.showCompleted),
  properties: z.array(z.enum(DISPLAY_PROPERTIES)).max(DISPLAY_PROPERTIES.length).catch(() => [...DEFAULT_VIEW.properties]),
  filters: z.object({
    state: z.array(id).max(50).catch(() => []),
    priority: z.array(z.number().int().min(0).max(4)).max(5).catch(() => []),
    assignee: z.array(id.nullable()).max(200).catch(() => [])
  }).catch(() => ({ state: [], priority: [], assignee: [] }))
})

/** Reads stored options (e.g. from localStorage), keeping what's valid and defaulting the rest. */
export function parseViewOptions(raw: unknown): ViewOptions {
  const input = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  return viewSchema.parse(input) as ViewOptions
}

const COMPLETED_TYPES = new Set(['completed', 'canceled'])

export function filterIssues(issues: readonly Issue[], view: ViewOptions, team: TeamWithStates): Issue[] {
  const hidden = view.showCompleted
    ? new Set<string>()
    : new Set(team.states.filter(s => COMPLETED_TYPES.has(s.type)).map(s => s.id))
  const { state, priority, assignee } = view.filters
  return issues.filter(issue =>
    !hidden.has(issue.stateId)
    && (state.length === 0 || state.includes(issue.stateId))
    && (priority.length === 0 || priority.includes(issue.priority))
    && (assignee.length === 0 || assignee.includes(issue.assigneeId))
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
  kind: IssuePropertyKind | null
  /** The group's property value: what a dropped issue is set to. */
  value: string | number | null
  /** A value with no current option (a deleted status, a member who left): no drops or creates. */
  stale: boolean
  issues: Issue[]
}

/** Filtered issues → ordered groups. Every issue lands in exactly one group. */
export function buildGroups(issues: readonly Issue[], view: ViewOptions, team: TeamWithStates, members: readonly Member[]): IssueGroup[] {
  const visible = sortIssues(filterIssues(issues, view, team), view.ordering)
  if (view.grouping === 'none') {
    return [{ key: 'all', label: 'All issues', kind: null, value: null, stale: false, issues: visible }]
  }

  const kind = view.grouping
  const groups = new Map<string | number | null, IssueGroup>()
  for (const option of propertyOptions(kind, team, members)) {
    groups.set(option.value, { key: String(option.value), label: option.label, kind, value: option.value, stale: false, issues: [] })
  }
  for (const issue of visible) {
    const value = propertyValue(issue, kind)
    let group = groups.get(value)
    if (!group) {
      group = { key: `unknown-${String(value)}`, label: 'Unknown', kind, value, stale: true, issues: [] }
      groups.set(value, group)
    }
    group.issues.push(issue)
  }

  const hiddenStates = kind === 'state' && !view.showCompleted
    ? new Set(team.states.filter(s => COMPLETED_TYPES.has(s.type)).map(s => s.id))
    : new Set<string>()
  return [...groups.values()].filter(g =>
    g.issues.length > 0 || (view.showEmptyGroups && !hiddenStates.has(String(g.value)))
  )
}

/** The change a drop on a group makes; null when the view isn't grouped by a property. */
export function dropPatch(grouping: ViewGrouping, value: string | number | null): UpdateIssueInput | null {
  return grouping === 'none' ? null : propertyPatch(grouping, value)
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
  return Object.values(filters).filter(values => values.length > 0).length
}

export function toggleFilterValue<F extends FilterField>(filters: IssueFilters, field: F, value: IssueFilters[F][number]): IssueFilters {
  const current = filters[field] as IssueFilters[F][number][]
  const next = current.includes(value) ? current.filter(v => v !== value) : [...current, value]
  return { ...filters, [field]: next }
}
