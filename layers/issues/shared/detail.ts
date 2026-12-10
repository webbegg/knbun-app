import { z } from 'zod'
import type { ActivityField, IssueActivity, IssueComment, TimelineEntry } from './types'

export const COMMENT_MAX = 10_000

export const commentInputSchema = z.object({
  body: z.string().trim().min(1, 'Write a comment').max(COMMENT_MAX)
})
export type CommentInput = z.infer<typeof commentInputSchema>

interface TrackedFields {
  title: string
  stateId: string
  priority: number
  assigneeId: string | null
  parentId: string | null
}

const TRACKED: [keyof TrackedFields, ActivityField][] = [
  ['title', 'title'],
  ['stateId', 'state'],
  ['priority', 'priority'],
  ['assigneeId', 'assignee'],
  ['parentId', 'parent']
]

const asText = (value: string | number | null | undefined) => value === null || value === undefined ? null : String(value)

/**
 * What a patch changes, as activity entries. Description edits are not
 * tracked: they happen in many small saves and would drown the timeline.
 */
export function issueChanges(before: TrackedFields, patch: Partial<TrackedFields & { description: string }>): { field: ActivityField, from: string | null, to: string | null }[] {
  return TRACKED
    .filter(([key]) => patch[key] !== undefined && patch[key] !== before[key])
    .map(([key, field]) => ({ field, from: asText(before[key]), to: asText(patch[key]) }))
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
