import { sql } from 'drizzle-orm'
import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'
// Relative imports on purpose: drizzle-kit loads schema files without Nuxt aliases.
import { users } from '../../../auth/server/db/schema'
import { teams, workflowStates } from '../../../workspace/server/db/schema'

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
  creatorId: text('creator_id').notNull().references(() => users.id),
  createdAt: timestamp('created_at'),
  updatedAt: timestamp('updated_at')
}, t => [
  uniqueIndex('issues_team_number_idx').on(t.teamId, t.number),
  index('issues_state_idx').on(t.stateId),
  index('issues_assignee_idx').on(t.assigneeId)
])
