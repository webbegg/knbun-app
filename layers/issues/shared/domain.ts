import { z } from 'zod'

/** Priority values as stored. 0 means "no priority" and sorts last. */
export const PRIORITIES = [
  { value: 0, label: 'No priority' },
  { value: 1, label: 'Urgent' },
  { value: 2, label: 'High' },
  { value: 3, label: 'Medium' },
  { value: 4, label: 'Low' }
] as const
export type Priority = typeof PRIORITIES[number]['value']

export const TITLE_MAX = 255
export const DESCRIPTION_MAX = 10_000

/** How long a deleted issue stays in the trash (restorable) before it is purged for good. */
export const TRASH_DAYS = 30

export function issueIdentifier(teamKey: string, number: number): string {
  return `${teamKey}-${number}`
}

// Up to 9 digits keeps the number a safe integer and the team key bounded like deriveTeamKey's.
const IDENTIFIER_PATTERN = /^([A-Za-z]{1,10})-([1-9]\d{0,8})$/

/** "eng-42" → { teamKey: 'ENG', number: 42 }; null if it isn't an identifier. */
export function parseIssueIdentifier(value: string): { teamKey: string, number: number } | null {
  const match = IDENTIFIER_PATTERN.exec(value)
  if (!match) {
    return null
  }
  return { teamKey: match[1]!.toUpperCase(), number: Number(match[2]) }
}

const priorityRank = (priority: number) => priority === 0 ? 5 : priority

/** Default list order: urgent → low, then no priority; newest first within a priority. */
export function compareIssues(a: { priority: number, createdAt: number }, b: { priority: number, createdAt: number }): number {
  return priorityRank(a.priority) - priorityRank(b.priority) || b.createdAt - a.createdAt
}

/** One group per state in workflow order (empty groups included), each sorted with compareIssues. */
export function groupIssuesByState<S extends { id: string }, I extends { stateId: string, priority: number, createdAt: number }>(
  states: readonly S[],
  issues: readonly I[]
): { state: S, issues: I[] }[] {
  return states.map(state => ({
    state,
    issues: issues.filter(issue => issue.stateId === state.id).sort(compareIssues)
  }))
}

const title = z.string().trim().min(1, 'Enter a title').max(TITLE_MAX)
const description = z.string().max(DESCRIPTION_MAX)
const priority = z.number().int().min(0).max(4)
const id = z.string().min(1).max(64)

export const LABELS_PER_ISSUE_MAX = 20
/** The issue's whole set of labels; repeats are dropped before counting. */
const labelIds = z.array(id).max(LABELS_PER_ISSUE_MAX * 5)
  .transform(ids => [...new Set(ids)])
  .refine(ids => ids.length <= LABELS_PER_ISSUE_MAX, `An issue can have up to ${LABELS_PER_ISSUE_MAX} labels`)

export const createIssueSchema = z.object({
  title,
  description: description.optional(),
  stateId: id.optional(),
  priority: priority.default(0),
  assigneeId: id.nullable().optional(),
  parentId: id.nullable().optional(),
  labelIds: labelIds.optional(),
  projectId: id.nullable().optional()
})
export type CreateIssueInput = z.input<typeof createIssueSchema>

export const updateIssueSchema = z.object({
  title: title.optional(),
  description: description.optional(),
  stateId: id.optional(),
  priority: priority.optional(),
  assigneeId: id.nullable().optional(),
  parentId: id.nullable().optional(),
  labelIds: labelIds.optional(),
  projectId: id.nullable().optional(),
  /** Must be a milestone of the project the issue ends up in. Changing the project clears it. */
  milestoneId: id.nullable().optional()
}).refine(patch => Object.values(patch).some(value => value !== undefined), 'Nothing to update')
export type UpdateIssueInput = z.infer<typeof updateIssueSchema>
