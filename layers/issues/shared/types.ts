import { Schema } from 'effect'

// Each schema is the API's wire contract; each type is derived from it, so the two cannot drift.

/** An array the app may treat as a plain (mutable) array, as before. */
const List = <S extends Schema.Top>(item: S) => Schema.mutable(Schema.Array(item))

export const Issue = Schema.Struct({
  id: Schema.String,
  teamId: Schema.String,
  number: Schema.Number,
  /** Human id, e.g. "ENG-42". */
  identifier: Schema.String,
  title: Schema.String,
  description: Schema.String,
  stateId: Schema.String,
  priority: Schema.Number,
  assigneeId: Schema.NullOr(Schema.String),
  /** Parent issue in the same team; children are the sub-issues. */
  parentId: Schema.NullOr(Schema.String),
  /** Workspace labels, by name. */
  labelIds: List(Schema.String),
  /** A workspace project, or null. */
  projectId: Schema.NullOr(Schema.String),
  /** A milestone of its project, or null. */
  milestoneId: Schema.NullOr(Schema.String),
  creatorId: Schema.String,
  /** Epoch milliseconds. */
  createdAt: Schema.Number,
  updatedAt: Schema.Number,
  /** Epoch ms while the issue is in the trash (read-only, restorable), else null. */
  deletedAt: Schema.NullOr(Schema.Number),
  deletedBy: Schema.NullOr(Schema.String)
})
export type Issue = typeof Issue.Type
export const Issues = List(Issue)

export const ACTIVITY_FIELDS = ['title', 'state', 'priority', 'assignee', 'parent', 'label', 'project', 'milestone'] as const
export type ActivityField = typeof ACTIVITY_FIELDS[number]

/**
 * One property change. `from`/`to` are raw values (ids, priority numbers); the UI resolves names.
 * A label added has its id in `to`; one removed, in `from`.
 */
export const IssueActivity = Schema.Struct({
  id: Schema.String,
  actorId: Schema.String,
  field: Schema.Literals(ACTIVITY_FIELDS),
  from: Schema.NullOr(Schema.String),
  to: Schema.NullOr(Schema.String),
  createdAt: Schema.Number
})
export type IssueActivity = typeof IssueActivity.Type

export const IssueComment = Schema.Struct({
  id: Schema.String,
  authorId: Schema.String,
  /** Markdown. */
  body: Schema.String,
  createdAt: Schema.Number,
  updatedAt: Schema.Number
})
export type IssueComment = typeof IssueComment.Type

export const TimelineEntry = Schema.Union([
  Schema.Struct({ kind: Schema.Literal('created'), id: Schema.Literal('created'), actorId: Schema.String, createdAt: Schema.Number }),
  Schema.Struct({ kind: Schema.Literal('activity'), ...IssueActivity.fields }),
  Schema.Struct({ kind: Schema.Literal('comment'), ...IssueComment.fields })
])
export type TimelineEntry = typeof TimelineEntry.Type
export const Timeline = List(TimelineEntry)
