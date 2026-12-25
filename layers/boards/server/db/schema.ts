import { index, integer, primaryKey, real, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import type { AnySQLiteColumn } from 'drizzle-orm/sqlite-core'
// Relative imports on purpose: drizzle-kit loads schema files without Nuxt aliases.
import { users } from '../../../auth/server/db/schema'
import { projects, workspaces } from '../../../workspace/server/db/schema'

/**
 * Every card of a workspace's boards; a board is a card of type `board`. A top-level board has
 * no `board_id`. `project_id` is the project of the root board, copied to every card below it
 * (and rewritten with the subtree when a card moves under a root of another project), so
 * deleting a project or workspace deletes its cards in SQL. Times are epoch milliseconds.
 */
export const boardCards = sqliteTable('board_cards', {
  /** Chosen by the client (a UUIDv7); unique over all workspaces. */
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  /** Null for a board of the workspace itself. */
  projectId: text('project_id').references(() => projects.id, { onDelete: 'cascade' }),
  /** The board the card is on; null only for a top-level board. Deleting a board deletes its cards. */
  boardId: text('board_id').references((): AnySQLiteColumn => boardCards.id, { onDelete: 'cascade' }),
  /** The column the card is in, if any. Deleting a column deletes its cards. */
  columnId: text('column_id').references((): AnySQLiteColumn => boardCards.id, { onDelete: 'cascade' }),
  createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
  type: text('type', { enum: ['note', 'board', 'column', 'todo', 'line', 'ref'] }).notNull(),
  /** Fractional key ordering the cards of a column. */
  sortKey: text('sort_key').notNull().default(''),
  x: real('x').notNull(),
  y: real('y').notNull(),
  w: real('w').notNull(),
  h: real('h').notNull(),
  z: real('z').notNull(),
  color: text('color'),
  content: text('content', { mode: 'json' }).notNull(),
  /** The concurrency token: goes up by one for each batch that touches the card. */
  rev: integer('rev').notNull(),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
  /** Set while the card is in the trash. */
  deletedAt: integer('deleted_at'),
  /** `plainTextOf(card)`, written with every save: what card search matches. */
  searchText: text('search_text').notNull().default(''),
  /** A ref card's target (`ref` content `kind` and `targetId`), for backlinks; null for other cards. */
  refKind: text('ref_kind', { enum: ['issue', 'doc', 'idea'] }),
  refId: text('ref_id')
}, t => [
  index('board_cards_workspace_board_idx').on(t.workspaceId, t.boardId),
  index('board_cards_workspace_column_idx').on(t.workspaceId, t.columnId),
  index('board_cards_workspace_project_idx').on(t.workspaceId, t.projectId),
  index('board_cards_project_idx').on(t.projectId),
  index('board_cards_deleted_idx').on(t.deletedAt),
  index('board_cards_workspace_ref_idx').on(t.workspaceId, t.refKind, t.refId)
])

/**
 * Op batches applied, by the client's batch id, so a retried batch gets its first result.
 * The key holds the workspace and the member: the same id from anyone else is a new batch.
 */
export const boardAppliedBatches = sqliteTable('board_applied_batches', {
  workspaceId: text('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  actorId: text('actor_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  batchId: text('batch_id').notNull(),
  /** Fingerprint of the ops, to refuse the id being reused for different ones. */
  opsHash: text('ops_hash').notNull(),
  result: text('result', { mode: 'json' }).notNull(),
  appliedAt: integer('applied_at').notNull()
}, t => [
  primaryKey({ columns: [t.workspaceId, t.actorId, t.batchId] }),
  index('board_applied_batches_applied_idx').on(t.appliedAt)
])
