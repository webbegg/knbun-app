import { and, asc, desc, eq, isNull, sql } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
import { alias } from 'drizzle-orm/sqlite-core'
import type { Db } from '#layers/core/server/db/client'
// Relative imports on purpose, like the schema files: drizzle-kit loads them without Nuxt aliases.
import { users } from '../../../auth/server/db/schema'
import { documentRevisions, documents } from '../db/schema'
import { likePattern } from '../../shared/domain'
import type { DocAuthor, DocFilter } from '../../shared/domain'
import type { DocumentRepository } from '../domain/ports'

const isForeignKeyViolation = (error: unknown) =>
  error instanceof Error && /FOREIGN KEY constraint failed/i.test(`${error.message} ${(error.cause as Error | undefined)?.message ?? ''}`)

const creator = alias(users, 'creator')
const updater = alias(users, 'updater')
const author = alias(users, 'author')

// Each alias has its own column types, so they are spelled out per alias.
const updaterColumns = { id: updater.id, name: updater.name, kind: updater.kind }
const creatorColumns = { id: creator.id, name: creator.name, kind: creator.kind }
const revisionAuthor = { id: author.id, name: author.name, kind: author.kind }
// The idea a revision cites: a scalar subquery on the table's name, not a schema import. The
// ideas layer sits on docs (D2), so this layer must not load its schema; no foreign key
// points here either (a deleted idea nulls `idea_id`).
const revisionIdeaTitle = sql<string | null>`(SELECT i.title FROM ideas i WHERE i.id = ${documentRevisions.ideaId})`
const toIdea = (ideaId: string | null, title: string | null) => ideaId === null || title === null ? null : { id: ideaId, title }
/** A left join with no user gives null (the account is gone). */
const toAuthor = (row: { id: string, name: string, kind: 'human' | 'agent' } | null): DocAuthor | null =>
  row === null ? null : { id: row.id, name: row.name, kind: row.kind }

const summaryColumns = {
  id: documents.id,
  title: documents.title,
  kind: documents.kind,
  projectId: documents.projectId,
  parentId: documents.parentId,
  version: documents.version,
  updatedAt: documents.updatedAt,
  updatedBy: updaterColumns
}

function filterBy(workspaceId: string, { projectId, kind }: DocFilter): SQL | undefined {
  return and(
    eq(documents.workspaceId, workspaceId),
    projectId === undefined ? undefined : projectId === null ? isNull(documents.projectId) : eq(documents.projectId, projectId),
    kind === undefined ? undefined : eq(documents.kind, kind)
  )
}

export function createDocumentRepository(db: Db): DocumentRepository {
  const summaries = () => db.select(summaryColumns).from(documents).leftJoin(updater, eq(updater.id, documents.updatedBy))
  type SummaryRow = Awaited<ReturnType<ReturnType<typeof summaries>['where']>>[number]
  const toSummary = ({ updatedAt, updatedBy, ...row }: SummaryRow) => ({ ...row, updatedAt: updatedAt.getTime(), updatedBy: toAuthor(updatedBy) })

  return {
    async list(workspaceId, filter) {
      const rows = await summaries().where(filterBy(workspaceId, filter)).orderBy(sql`lower(${documents.title})`, asc(documents.id))
      return rows.map(toSummary)
    },

    async find(workspaceId, id) {
      const [row] = await db
        .select({ ...summaryColumns, body: documents.body, createdAt: documents.createdAt, createdBy: creatorColumns })
        .from(documents)
        .leftJoin(updater, eq(updater.id, documents.updatedBy))
        .leftJoin(creator, eq(creator.id, documents.createdBy))
        .where(and(eq(documents.workspaceId, workspaceId), eq(documents.id, id)))
        .limit(1)
      if (!row) {
        return undefined
      }
      const { body, createdAt, createdBy, ...summary } = row
      return { ...toSummary(summary), body, createdAt: createdAt.getTime(), createdBy: toAuthor(createdBy) }
    },

    async chain(id, limit) {
      const rows = await db.all<{ id: string }>(sql`WITH RECURSIVE chain(id, parent_id, n) AS (
          SELECT id, parent_id, 1 FROM documents WHERE id = ${id}
          UNION ALL
          SELECT d.id, d.parent_id, c.n + 1 FROM documents d JOIN chain c ON d.id = c.parent_id WHERE c.n < ${limit}
        ) SELECT id FROM chain ORDER BY n`)
      return rows.map(row => row.id)
    },

    async height(id, limit) {
      const [row] = await db.all<{ height: number | null }>(sql`WITH RECURSIVE sub(id, n) AS (
          SELECT ${id}, 1
          UNION ALL
          SELECT d.id, s.n + 1 FROM documents d JOIN sub s ON d.parent_id = s.id WHERE s.n < ${limit}
        ) SELECT max(n) AS height FROM sub`)
      return row?.height ?? 1
    },

    async hasChildren(id) {
      const [row] = await db.select({ id: documents.id }).from(documents).where(eq(documents.parentId, id)).limit(1)
      return row !== undefined
    },

    async latestRevision(documentId) {
      const [row] = await db.select({ id: documentRevisions.id, authorId: documentRevisions.authorId, ideaId: documentRevisions.ideaId, createdAt: documentRevisions.createdAt })
        .from(documentRevisions)
        .where(eq(documentRevisions.documentId, documentId))
        .orderBy(desc(documentRevisions.createdAt), desc(sql`rowid`))
        .limit(1)
      return row && { ...row, createdAt: row.createdAt.getTime() }
    },

    async create({ id, workspaceId, projectId, parentId, kind, title, body, authorId, ideaId = null, at }, max) {
      // One batch (one transaction): the count guard and the insert are one statement, so
      // concurrent creates can't go over the cap, and the first revision lands with it.
      try {
        const [inserted] = await db.batch([
          db.run(sql`INSERT INTO documents (id, workspace_id, project_id, parent_id, kind, title, body, version, created_by, updated_by, created_at, updated_at)
            SELECT ${id}, ${workspaceId}, ${projectId}, ${parentId}, ${kind}, ${title}, ${body}, 1, ${authorId}, ${authorId}, ${at}, ${at}
            WHERE (SELECT count(*) FROM documents WHERE workspace_id = ${workspaceId}) < ${max}`),
          db.run(sql`INSERT INTO document_revisions (id, document_id, title, body, author_id, idea_id, created_at, updated_at)
            SELECT ${crypto.randomUUID()}, ${id}, ${title}, ${body}, ${authorId}, ${ideaId}, ${at}, ${at}
            WHERE EXISTS (SELECT 1 FROM documents WHERE id = ${id})`)
        ])
        return inserted.rowsAffected > 0 ? 'created' : 'full'
      } catch (error) {
        // Its project or parent went meanwhile (a cascade outside the write lock).
        if (isForeignKeyViolation(error)) {
          return 'gone'
        }
        throw error
      }
    },

    async update(id, version, { authorId, at, ...fields }, revision) {
      const current = and(eq(documents.id, id), eq(documents.version, version))
      // The revision is written only if the UPDATE just before it in this batch applied:
      // `changes()` is the row count of the connection's previous statement.
      const updateApplied = sql`changes() = 1`
      try {
        const [updated] = await db.batch([
          db.update(documents)
            .set({ ...fields, version: version + 1, updatedBy: authorId, updatedAt: new Date(at) })
            .where(current),
          revision.type === 'insert'
            ? db.run(sql`INSERT INTO document_revisions (id, document_id, title, body, author_id, idea_id, created_at, updated_at)
                SELECT ${revision.id}, ${id}, ${revision.title}, ${revision.body}, ${authorId}, ${revision.ideaId ?? null}, ${at}, ${at}
                WHERE ${updateApplied}`)
            : revision.type === 'coalesce'
              ? db.update(documentRevisions)
                  .set({ title: revision.title, body: revision.body, updatedAt: new Date(at) })
                  .where(and(eq(documentRevisions.id, revision.id), updateApplied))
              : db.run(sql`SELECT 1`)
        ])
        return updated.rowsAffected > 0
      } catch (error) {
        if (isForeignKeyViolation(error)) {
          return false
        }
        throw error
      }
    },

    async delete(id) {
      const result = await db.delete(documents).where(eq(documents.id, id))
      return result.rowsAffected > 0
    },

    async search(workspaceId, query, filter, limit) {
      const pattern = likePattern(query)
      const inTitle = sql`${documents.title} LIKE ${pattern} ESCAPE '\\'`
      const inBody = sql`${documents.body} LIKE ${pattern} ESCAPE '\\'`
      const rows = await db.select({ ...summaryColumns, body: documents.body })
        .from(documents)
        .leftJoin(updater, eq(updater.id, documents.updatedBy))
        .where(and(filterBy(workspaceId, filter), sql`(${inTitle} OR ${inBody})`))
        .orderBy(desc(inTitle), desc(documents.updatedAt), desc(sql`documents.rowid`))
        .limit(limit)
      return rows.map(({ body, ...summary }) => ({ ...toSummary(summary), body }))
    },

    async listRevisions(documentId) {
      const rows = await db.select({
        id: documentRevisions.id,
        title: documentRevisions.title,
        author: revisionAuthor,
        ideaId: documentRevisions.ideaId,
        ideaTitle: revisionIdeaTitle,
        createdAt: documentRevisions.createdAt,
        updatedAt: documentRevisions.updatedAt
      })
        .from(documentRevisions)
        .leftJoin(author, eq(author.id, documentRevisions.authorId))
        .where(eq(documentRevisions.documentId, documentId))
        .orderBy(desc(documentRevisions.createdAt), desc(sql`document_revisions.rowid`))
      return rows.map(({ ideaId, ideaTitle, ...row }) => ({ ...row, author: toAuthor(row.author), idea: toIdea(ideaId, ideaTitle), createdAt: row.createdAt.getTime(), updatedAt: row.updatedAt.getTime() }))
    },

    async findRevision(documentId, id) {
      const [row] = await db.select({
        id: documentRevisions.id,
        title: documentRevisions.title,
        body: documentRevisions.body,
        author: revisionAuthor,
        ideaId: documentRevisions.ideaId,
        ideaTitle: revisionIdeaTitle,
        createdAt: documentRevisions.createdAt,
        updatedAt: documentRevisions.updatedAt
      })
        .from(documentRevisions)
        .leftJoin(author, eq(author.id, documentRevisions.authorId))
        .where(and(eq(documentRevisions.documentId, documentId), eq(documentRevisions.id, id)))
        .limit(1)
      if (!row) {
        return undefined
      }
      const { ideaId, ideaTitle, ...revision } = row
      return { ...revision, author: toAuthor(revision.author), idea: toIdea(ideaId, ideaTitle), createdAt: revision.createdAt.getTime(), updatedAt: revision.updatedAt.getTime() }
    }
  }
}
