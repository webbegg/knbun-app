import { Schema } from 'effect'
import type { ActivityField, IssueActivity, IssueComment, TimelineEntry } from './types'

export const COMMENT_MAX = 10_000

export const CommentPayload = Schema.Struct({
  body: Schema.Trim.check(Schema.isMinLength(1, { message: 'Write a comment' }), Schema.isMaxLength(COMMENT_MAX))
})
export type CommentInput = typeof CommentPayload.Type

interface TrackedFields {
  title: string
  stateId: string
  priority: number
  assigneeId: string | null
  parentId: string | null
  projectId: string | null
  milestoneId: string | null
  labelIds: readonly string[]
}

type ScalarField = Exclude<keyof TrackedFields, 'labelIds'>

const TRACKED: [ScalarField, ActivityField][] = [
  ['title', 'title'],
  ['stateId', 'state'],
  ['priority', 'priority'],
  ['assigneeId', 'assignee'],
  ['parentId', 'parent'],
  ['projectId', 'project'],
  ['milestoneId', 'milestone']
]

const asText = (value: string | number | null | undefined) => value === null || value === undefined ? null : String(value)

/**
 * What a patch changes, as activity entries. Description edits are not
 * tracked: they happen in many small saves and would drown the timeline.
 */
export function issueChanges(before: TrackedFields, patch: Partial<TrackedFields & { description: string }>): { field: ActivityField, from: string | null, to: string | null }[] {
  const changes = TRACKED
    .filter(([key]) => patch[key] !== undefined && patch[key] !== before[key])
    .map(([key, field]) => ({ field, from: asText(before[key]), to: asText(patch[key]) }))
  if (patch.labelIds) {
    // One entry per label added (in `to`) or removed (in `from`).
    const had = new Set(before.labelIds)
    const has = new Set(patch.labelIds)
    changes.push(
      ...patch.labelIds.filter(id => !had.has(id)).map(id => ({ field: 'label' as const, from: null, to: id })),
      ...before.labelIds.filter(id => !has.has(id)).map(id => ({ field: 'label' as const, from: id, to: null }))
    )
  }
  return changes
}

/**
 * True if `parentId` is the issue itself or one of its descendants.
 * `parentOf` maps every issue of the team to its parent.
 */
export function createsParentCycle(issueId: string, parentId: string | null, parentOf: ReadonlyMap<string, string | null>): boolean {
  const seen = new Set<string>()
  for (let current = parentId; current; current = parentOf.get(current) ?? null) {
    if (current === issueId || seen.has(current)) {
      return true
    }
    seen.add(current)
  }
  return false
}

/**
 * The parents of `issue`, from the top one down (the breadcrumb), looked up in `issues`.
 * The walk starts from the issue itself, so it works for one that isn't in the list (a
 * deleted issue). `cut` is true when a parent is missing from the list (deleted, not
 * loaded): the chain shown is only the part below it. A corrupt loop stops the walk.
 */
export function ancestorsOfIssue<T extends { id: string, parentId: string | null }>(
  issues: readonly T[],
  issue: { id: string, parentId: string | null }
): { chain: T[], cut: boolean } {
  const byId = new Map(issues.map(i => [i.id, i]))
  const chain: T[] = []
  const seen = new Set([issue.id])
  for (let parentId = issue.parentId; parentId && !seen.has(parentId);) {
    const parent = byId.get(parentId)
    if (!parent) {
      return { chain, cut: true }
    }
    seen.add(parent.id)
    chain.unshift(parent)
    parentId = parent.parentId
  }
  return { chain, cut: false }
}

/** Creation first, then activity and comments in time order. */
export function buildTimeline(
  issue: { creatorId: string, createdAt: number },
  activity: readonly IssueActivity[],
  comments: readonly IssueComment[]
): TimelineEntry[] {
  const entries: TimelineEntry[] = [
    ...activity.map(entry => ({ kind: 'activity' as const, ...entry })),
    ...comments.map(comment => ({ kind: 'comment' as const, ...comment }))
  ].sort((a, b) => a.createdAt - b.createdAt)
  return [{ kind: 'created', id: 'created', actorId: issue.creatorId, createdAt: issue.createdAt }, ...entries]
}
