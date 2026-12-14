import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
// Relative imports on purpose: drizzle-kit loads schema files without Nuxt aliases.
import { users } from '../../../auth/server/db/schema'
import { issues } from '../../../issues/server/db/schema'
import { projects, teams, workspaces } from '../../../workspace/server/db/schema'
import { ACTIVITY_KINDS, ARTIFACT_KINDS, SESSION_OUTCOMES, SESSION_STATES, SESSION_TOOLS } from '../../shared/sessions'

/**
 * One external agent run started from knbun (M2 S2, D4). Its target survives deletion as
 * `target_label`; `team_id` keeps an issue session's visibility after the issue is purged,
 * and `project_id` is the project when it was opened (a snapshot, never updated).
 */
export const agentSessions = sqliteTable('agent_sessions', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  /** The agent member it acts as (D6). Agent accounts are never deleted, only removed. */
  agentId: text('agent_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
  targetKind: text('target_kind', { enum: ['issue', 'project'] }).notNull(),
  targetLabel: text('target_label').notNull(),
  /** Set null when the trash purge hard-deletes the issue. */
  targetIssueId: text('target_issue_id').references(() => issues.id, { onDelete: 'set null' }),
  teamId: text('team_id').references(() => teams.id, { onDelete: 'cascade' }),
  projectId: text('project_id').references(() => projects.id, { onDelete: 'set null' }),
  tool: text('tool', { enum: SESSION_TOOLS }).notNull(),
  state: text('state', { enum: SESSION_STATES }).notNull().default('pending'),
  summary: text('summary'),
  outcome: text('outcome', { enum: SESSION_OUTCOMES }),
  createdAt: integer('created_at', { mode: 'number' }).notNull(),
  updatedAt: integer('updated_at', { mode: 'number' }).notNull(),
  /** The stale clock: the last authenticated call, starting at `created_at`. */
  lastCallAt: integer('last_call_at', { mode: 'number' }).notNull(),
  /** When its token stops working; past it, the session reads stale. */
  expiresAt: integer('expires_at', { mode: 'number' }).notNull(),
  completedAt: integer('completed_at', { mode: 'number' })
}, t => [
  index('agent_sessions_workspace_idx').on(t.workspaceId, t.state),
  index('agent_sessions_agent_idx').on(t.agentId),
  index('agent_sessions_project_idx').on(t.projectId)
])

export const agentSessionActivities = sqliteTable('agent_session_activities', {
  id: text('id').primaryKey(),
  sessionId: text('session_id').notNull().references(() => agentSessions.id, { onDelete: 'cascade' }),
  kind: text('kind', { enum: ACTIVITY_KINDS }).notNull(),
  body: text('body').notNull(),
  createdAt: integer('created_at', { mode: 'number' }).notNull()
}, t => [
  index('agent_session_activities_session_idx').on(t.sessionId, t.createdAt)
])

export const agentSessionArtifacts = sqliteTable('agent_session_artifacts', {
  id: text('id').primaryKey(),
  sessionId: text('session_id').notNull().references(() => agentSessions.id, { onDelete: 'cascade' }),
  kind: text('kind', { enum: ARTIFACT_KINDS }).notNull(),
  url: text('url'),
  /** An issue identifier, for kind `issue` (identifiers are never reused). */
  issue: text('issue'),
  documentId: text('document_id'),
  title: text('title'),
  createdAt: integer('created_at', { mode: 'number' }).notNull()
}, t => [
  index('agent_session_artifacts_session_idx').on(t.sessionId)
])
