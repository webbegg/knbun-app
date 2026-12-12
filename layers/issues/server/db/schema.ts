import { sql } from 'drizzle-orm'
import { index, integer, primaryKey, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'
import type { AnySQLiteColumn } from 'drizzle-orm/sqlite-core'
// Relative imports on purpose: drizzle-kit loads schema files without Nuxt aliases.
import { users } from '../../../auth/server/db/schema'
import { labels, projectMilestones, projects, teams, workflowStates } from '../../../workspace/server/db/schema'

const timestamp = (name: string) => integer(name, { mode: 'timestamp_ms' }).notNull().default(sql`(unixepoch() * 1000)`)

export const issues = sqliteTable('issues', {
  id: text('id').primaryKey(),
  teamId: text('team_id').notNull().references(() => teams.id, { onDelete: 'cascade' }),
  /** Per-team sequence behind the "ENG-42" identifier. */
  number: integer('number').notNull(),
  title: text('title').notNull(),
  description: text('description').notNull().default(''),
  stateId: text('state_id').notNull().references(() => workflowStates.id),
  priority: integer('priority').notNull().default(0),
  assigneeId: text('assignee_id').references(() => users.id, { onDelete: 'set null' }),
  /** Same-team parent; deleting the parent promotes its sub-issues. */
  parentId: text('parent_id').references((): AnySQLiteColumn => issues.id, { onDelete: 'set null' }),
  /** A project of the team's workspace; deleting the project takes its issues out of it. */
  projectId: text('project_id').references(() => projects.id, { onDelete: 'set null' }),
  /** A milestone of the issue's project; cleared when the issue leaves it or the milestone goes. */
  milestoneId: text('milestone_id').references(() => projectMilestones.id, { onDelete: 'set null' }),
  creatorId: text('creator_id').notNull().references(() => users.id),
  createdAt: timestamp('created_at'),
  updatedAt: timestamp('updated_at'),
  /** Set while the issue is in the trash; it is purged for good some days later. */
  deletedAt: integer('deleted_at', { mode: 'timestamp_ms' }),
  deletedBy: text('deleted_by').references(() => users.id, { onDelete: 'set null' })
}, t => [
  uniqueIndex('issues_team_number_idx').on(t.teamId, t.number),
  index('issues_deleted_idx').on(t.deletedAt),
  index('issues_state_idx').on(t.stateId),
  index('issues_assignee_idx').on(t.assigneeId),
  index('issues_parent_idx').on(t.parentId),
  index('issues_project_idx').on(t.projectId),
  index('issues_milestone_idx').on(t.milestoneId)
])

/** Which labels an issue has. Deleting a label takes it off every issue. */
export const issueLabels = sqliteTable('issue_labels', {
  issueId: text('issue_id').notNull().references(() => issues.id, { onDelete: 'cascade' }),
  labelId: text('label_id').notNull().references(() => labels.id, { onDelete: 'cascade' })
}, t => [
  primaryKey({ columns: [t.issueId, t.labelId] }),
  index('issue_labels_label_idx').on(t.labelId)
])

export const issueComments = sqliteTable('issue_comments', {
  id: text('id').primaryKey(),
  issueId: text('issue_id').notNull().references(() => issues.id, { onDelete: 'cascade' }),
  authorId: text('author_id').notNull().references(() => users.id),
  body: text('body').notNull(),
  createdAt: timestamp('created_at'),
  updatedAt: timestamp('updated_at')
}, t => [
  index('issue_comments_issue_idx').on(t.issueId, t.createdAt)
])

/** Property changes, one row per field. Creation is implied by the issue row itself. */
export const issueActivity = sqliteTable('issue_activity', {
  id: text('id').primaryKey(),
  issueId: text('issue_id').notNull().references(() => issues.id, { onDelete: 'cascade' }),
  actorId: text('actor_id').notNull().references(() => users.id),
  /** "label" rows have the label id in `to` when it was added, in `from` when removed. */
  field: text('field', { enum: ['title', 'state', 'priority', 'assignee', 'parent', 'label', 'project', 'milestone'] }).notNull(),
  from: text('from_value'),
  to: text('to_value'),
  createdAt: timestamp('created_at')
}, t => [
  index('issue_activity_issue_idx').on(t.issueId, t.createdAt)
])
