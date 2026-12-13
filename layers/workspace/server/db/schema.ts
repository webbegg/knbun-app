import { sql } from 'drizzle-orm'
import { index, integer, primaryKey, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'
// Relative import on purpose: drizzle-kit loads schema files without Nuxt aliases.
import { users } from '../../../auth/server/db/schema'

const createdAt = () => integer('created_at', { mode: 'timestamp_ms' }).notNull().default(sql`(unixepoch() * 1000)`)

export const workspaces = sqliteTable('workspaces', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  createdAt: createdAt()
})

export const workspaceMembers = sqliteTable('workspace_members', {
  workspaceId: text('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  role: text('role', { enum: ['owner', 'admin', 'member'] }).notNull(),
  createdAt: createdAt()
}, t => [
  primaryKey({ columns: [t.workspaceId, t.userId] }),
  index('workspace_members_user_idx').on(t.userId)
])

export const teams = sqliteTable('teams', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  key: text('key').notNull(),
  /** The last issue number handed out. Only ever grows, so a deleted issue's number is never reused. */
  issueCounter: integer('issue_counter').notNull().default(0),
  /** Set while archived: hidden from the sidebar, its issues read-only. Key and numbers stay taken. */
  archivedAt: integer('archived_at', { mode: 'timestamp_ms' }),
  createdAt: createdAt()
}, t => [
  uniqueIndex('teams_workspace_key_idx').on(t.workspaceId, t.key)
])

export const teamMembers = sqliteTable('team_members', {
  teamId: text('team_id').notNull().references(() => teams.id, { onDelete: 'cascade' }),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' })
}, t => [
  primaryKey({ columns: [t.teamId, t.userId] })
])

/** Workspace-wide labels; an issue can have several (see issues' issue_labels). */
export const labels = sqliteTable('labels', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  /**
   * nameKey(name), set on every write. Nullable only because the migration can't compute
   * it in SQL: rows are filled right after (core/server/db/backfills.ts).
   */
  nameKey: text('name_key'),
  /** "#rrggbb". */
  color: text('color').notNull(),
  createdAt: createdAt()
}, t => [
  // Names are unique per workspace whatever their case: "Bug" and "bug" would be confusing.
  uniqueIndex('labels_workspace_name_key_idx').on(t.workspaceId, t.nameKey),
  // Weaker (ASCII-only) but needs no backfill: it still guards rows without a key yet,
  // and an older release running on this schema.
  uniqueIndex('labels_workspace_name_idx').on(t.workspaceId, sql`lower(${t.name})`)
])

/** Workspace-wide projects; an issue of any team can be in one (issues.project_id). */
export const projects = sqliteTable('projects', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  /** nameKey(name); see labels.nameKey. */
  nameKey: text('name_key'),
  description: text('description').notNull().default(''),
  status: text('status', { enum: ['backlog', 'planned', 'started', 'paused', 'completed', 'canceled'] }).notNull(),
  leadId: text('lead_id').references(() => users.id, { onDelete: 'set null' }),
  /** "YYYY-MM-DD". */
  targetDate: text('target_date'),
  /** The git remote of the project's code (RepoUrl in projects/shared/projects.ts), or null. */
  repoUrl: text('repo_url'),
  createdAt: createdAt(),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull().default(sql`(unixepoch() * 1000)`)
}, t => [
  uniqueIndex('projects_workspace_name_key_idx').on(t.workspaceId, t.nameKey),
  // See labels: kept as a backstop.
  uniqueIndex('projects_workspace_name_idx').on(t.workspaceId, sql`lower(${t.name})`)
])

/** People on a project besides its lead. Only workspace members; they leave its projects with it. */
export const projectMembers = sqliteTable('project_members', {
  projectId: text('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  createdAt: createdAt()
}, t => [
  primaryKey({ columns: [t.projectId, t.userId] }),
  // "Projects I'm a member of", and removing someone from the workspace.
  index('project_members_user_idx').on(t.userId)
])

/**
 * Stages of a project. An issue in the project can be in one (issues.milestone_id).
 * Ordered by target date, undated ones last, then by when they were added.
 */
export const projectMilestones = sqliteTable('project_milestones', {
  id: text('id').primaryKey(),
  projectId: text('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  /** "YYYY-MM-DD". */
  targetDate: text('target_date'),
  createdAt: createdAt()
}, t => [
  // Unique per project whatever the case (ASCII), like the label and project names' backstop.
  uniqueIndex('project_milestones_project_name_idx').on(t.projectId, sql`lower(${t.name})`)
])

/** Short posts on a project, each with how it's going. The latest one is the project's health. */
export const projectUpdates = sqliteTable('project_updates', {
  id: text('id').primaryKey(),
  projectId: text('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  /** Null once the author's account is gone. */
  authorId: text('author_id').references(() => users.id, { onDelete: 'set null' }),
  health: text('health', { enum: ['on_track', 'at_risk', 'off_track'] }).notNull(),
  /** Markdown. */
  body: text('body').notNull(),
  createdAt: createdAt(),
  editedAt: integer('edited_at', { mode: 'timestamp_ms' })
}, t => [
  index('project_updates_project_idx').on(t.projectId, t.createdAt)
])

export const workflowStates = sqliteTable('workflow_states', {
  id: text('id').primaryKey(),
  teamId: text('team_id').notNull().references(() => teams.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  type: text('type', { enum: ['backlog', 'unstarted', 'started', 'completed', 'canceled'] }).notNull(),
  color: text('color').notNull(),
  position: integer('position').notNull()
}, t => [
  index('workflow_states_team_idx').on(t.teamId)
])
