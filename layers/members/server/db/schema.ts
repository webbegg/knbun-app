import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'
// Relative imports on purpose: drizzle-kit loads schema files without Nuxt aliases.
import { users } from '../../../auth/server/db/schema'
import { workspaces } from '../../../workspace/server/db/schema'

/**
 * Single-use invite links. Only a SHA-256 of the link's secret is stored; the link
 * is shown once, to whoever created it. An invite is pending while it is neither
 * accepted nor revoked and has not expired.
 */
export const workspaceInvites = sqliteTable('workspace_invites', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  /** Lowercased; only the account with this email can accept. */
  email: text('email').notNull(),
  role: text('role', { enum: ['admin', 'member'] }).notNull(),
  tokenHash: text('token_hash').notNull(),
  invitedBy: text('invited_by').notNull().references(() => users.id, { onDelete: 'cascade' }),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
  acceptedAt: integer('accepted_at', { mode: 'timestamp_ms' }),
  acceptedBy: text('accepted_by').references(() => users.id, { onDelete: 'set null' }),
  revokedAt: integer('revoked_at', { mode: 'timestamp_ms' })
}, t => [
  uniqueIndex('workspace_invites_token_idx').on(t.tokenHash),
  index('workspace_invites_workspace_idx').on(t.workspaceId)
])
