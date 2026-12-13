import { sql } from 'drizzle-orm'
import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'

export const users = sqliteTable('users', {
  id: text('id').primaryKey(),
  email: text('email').notNull().unique(),
  name: text('name').notNull(),
  passwordHash: text('password_hash').notNull(),
  /** Agents never log in with a password; they authenticate with API tokens. */
  kind: text('kind', { enum: ['human', 'agent'] }).notNull().default('human'),
  /** When the person proved they own `email` (null: not yet). Agents never verify. */
  emailVerifiedAt: integer('email_verified_at', { mode: 'timestamp_ms' }),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull().default(sql`(unixepoch() * 1000)`)
})

/** Single-use links that prove someone owns an email address. Only a SHA-256 of the secret is stored. */
export const emailVerifications = sqliteTable('email_verifications', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  /**
   * 'verify' proves the account's own address; 'change' moves the account to `email`
   * (a new address) once it is proven.
   */
  purpose: text('purpose', { enum: ['verify', 'change'] }).notNull().default('verify'),
  /** The address the link was sent to. A 'verify' link only works while the account still has it. */
  email: text('email').notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
  usedAt: integer('used_at', { mode: 'timestamp_ms' })
}, t => [
  index('email_verifications_user_idx').on(t.userId)
])

/** Bearer tokens. Only a SHA-256 of the secret is stored; the secret is shown once. */
export const apiTokens = sqliteTable('api_tokens', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  /** The first characters of the secret, so people can tell tokens apart. */
  prefix: text('prefix').notNull(),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull().default(sql`(unixepoch() * 1000)`),
  lastUsedAt: integer('last_used_at', { mode: 'timestamp_ms' }),
  revokedAt: integer('revoked_at', { mode: 'timestamp_ms' }),
  /**
   * The agent session a session token is bound to (M2 D7). A plain id: auth depends only on
   * core, so it doesn't reference the agents layer's table (D14); the agents layer revokes it.
   */
  sessionId: text('session_id'),
  /** When a session token stops working; null for a regular token. */
  expiresAt: integer('expires_at', { mode: 'timestamp_ms' })
}, t => [
  index('api_tokens_user_idx').on(t.userId),
  index('api_tokens_session_idx').on(t.sessionId)
])
