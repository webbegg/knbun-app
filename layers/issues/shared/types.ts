export interface Issue {
  id: string
  teamId: string
  number: number
  /** Human id, e.g. "ENG-42". */
  identifier: string
  title: string
  description: string
  stateId: string
  priority: number
  assigneeId: string | null
  /** Parent issue in the same team; children are the sub-issues. */
  parentId: string | null
  /** Workspace labels, by name. */
  labelIds: string[]
  /** A workspace project, or null. */
  projectId: string | null
  /** A milestone of its project, or null. */
  milestoneId: string | null
  creatorId: string
  /** Epoch milliseconds. */
  createdAt: number
  updatedAt: number
  /** Epoch ms while the issue is in the trash (read-only, restorable), else null. */
  deletedAt: number | null
  deletedBy: string | null
}

export type ActivityField = 'title' | 'state' | 'priority' | 'assignee' | 'parent' | 'label' | 'project' | 'milestone'

/**
 * One property change. `from`/`to` are raw values (ids, priority numbers); the UI resolves names.
 * A label added has its id in `to`; one removed, in `from`.
 */
export interface IssueActivity {
  id: string
  actorId: string
  field: ActivityField
  from: string | null
  to: string | null
  createdAt: number
}

export interface IssueComment {
  id: string
  authorId: string
  /** Markdown. */
  body: string
  createdAt: number
  updatedAt: number
}

export type TimelineEntry
  = | { kind: 'created', id: 'created', actorId: string, createdAt: number }
    | ({ kind: 'activity' } & IssueActivity)
    | ({ kind: 'comment' } & IssueComment)
