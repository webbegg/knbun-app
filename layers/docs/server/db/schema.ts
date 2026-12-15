import { sql } from 'drizzle-orm'
import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import type { AnySQLiteColumn } from 'drizzle-orm/sqlite-core'
// Relative imports on purpose: drizzle-kit loads schema files without Nuxt aliases.
import { users } from '../../../auth/server/db/schema'
import { projects, workspaces } from '../../../workspace/server/db/schema'

const timestamp = (name: string) => integer(name, { mode: 'timestamp_ms' }).notNull().default(sql`(unixepoch() * 1000)`)

/** Markdown documents of a workspace, or of one of its projects; nested up to DOC_DEPTH_MAX. */
export const documents = sqliteTable('documents', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  /** Null for a workspace-level document. Fixed at creation. */
  projectId: text('project_id').references(() => projects.id, { onDelete: 'cascade' }),
  /**
   * No ON DELETE (NO ACTION, checked at the end of the statement), so a project or workspace
   * delete cascading over a parent and its children still succeeds. The use-cases refuse a
   * direct delete of a document with children.
   */
  parentId: text('parent_id').references((): AnySQLiteColumn => documents.id),
  kind: text('kind', { enum: ['spec', 'decision', 'research', 'guidance', 'note', 'pitch'] }).notNull(),
  title: text('title').notNull(),
  body: text('body').notNull().default(''),
  /** The concurrency token: goes up on every update that changes something. */
  version: integer('version').notNull().default(1),
  createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
  updatedBy: text('updated_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at'),
  updatedAt: timestamp('updated_at')
}, t => [
  index('documents_workspace_project_idx').on(t.workspaceId, t.projectId),
  index('documents_parent_idx').on(t.parentId)
])

/** Recorded states of a document's title and body, with who wrote them. */
export const documentRevisions = sqliteTable('document_revisions', {
  id: text('id').primaryKey(),
  documentId: text('document_id').notNull().references(() => documents.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  body: text('body').notNull(),
  authorId: text('author_id').references(() => users.id, { onDelete: 'set null' }),
  /**
   * The idea this revision came from (M4 S1, D3). No foreign key on purpose: the ideas layer
   * sits on docs, so this schema must not import it; deleting an idea nulls it.
   */
  ideaId: text('idea_id'),
  createdAt: timestamp('created_at'),
  updatedAt: timestamp('updated_at')
}, t => [
  index('document_revisions_document_idx').on(t.documentId, t.createdAt)
])

export const documentComments = sqliteTable('document_comments', {
  id: text('id').primaryKey(),
  documentId: text('document_id').notNull().references(() => documents.id, { onDelete: 'cascade' }),
  authorId: text('author_id').references(() => users.id, { onDelete: 'set null' }),
  body: text('body').notNull(),
  createdAt: timestamp('created_at'),
  editedAt: integer('edited_at', { mode: 'timestamp_ms' })
}, t => [
  index('document_comments_document_idx').on(t.documentId, t.createdAt)
])
