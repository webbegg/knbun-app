import { sql } from 'drizzle-orm'
import { integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'
// Relative imports on purpose: drizzle-kit loads schema files without Nuxt aliases.
import { issues } from '../../../issues/server/db/schema'
import { projects } from '../../../workspace/server/db/schema'
import { agentSessions } from '../../../agents/server/db/schema'

/**
 * A coding session's working copy (M6 S1, S2, L4): one row per `coding` agent session, beside
 * it. `ended_at` is set once the working copy is removed; while it is null the issue has its one
 * open coding session (the partial unique index).
 */
export const codingSessions = sqliteTable('coding_sessions', {
  sessionId: text('session_id').primaryKey().references(() => agentSessions.id, { onDelete: 'cascade' }),
  /** Set null when the trash purge hard-deletes the issue. */
  issueId: text('issue_id').references(() => issues.id, { onDelete: 'set null' }),
  projectId: text('project_id').references(() => projects.id, { onDelete: 'set null' }),
  /** The project's checkout the working copy is a worktree of: removing it needs both. */
  checkoutPath: text('checkout_path').notNull(),
  path: text('path').notNull(),
  branch: text('branch').notNull(),
  /** The checkout's commit the working copy started from: the diff's base. */
  baseCommit: text('base_commit').notNull(),
  /**
   * JSON: `knbun.json` as decoded at start (setup, test, network). Kept here, never read again
   * from the working copy, so the agent can't widen its own allowed hosts.
   */
  config: text('config').notNull(),
  /** When `knbun.json`'s setup commands ran successfully (M6 S4); null while they are still to run. */
  setupAt: integer('setup_at', { mode: 'number' }),
  /** The draft PR knbun opened from it (M6 S5). */
  prUrl: text('pr_url'),
  createdAt: integer('created_at', { mode: 'number' }).notNull(),
  endedAt: integer('ended_at', { mode: 'number' })
}, t => [
  uniqueIndex('coding_sessions_open_issue_idx').on(t.issueId).where(sql`ended_at IS NULL`)
])
