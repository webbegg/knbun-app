import { and, asc, eq, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/sqlite-core'
import type { Db } from '#layers/core/server/db/client'
// Relative imports on purpose, like the schema files: drizzle-kit loads them without Nuxt aliases.
import { users } from '../../../auth/server/db/schema'
import { documentComments } from '../db/schema'
import type { DocComment } from '../../shared/domain'
import type { DocCommentRepository } from '../domain/ports'

const isForeignKeyViolation = (error: unknown) =>
  error instanceof Error && /FOREIGN KEY constraint failed/i.test(`${error.message} ${(error.cause as Error | undefined)?.message ?? ''}`)

const author = alias(users, 'author')

export function createDocCommentRepository(db: Db): DocCommentRepository {
  const select = () => db
    .select({
      id: documentComments.id,
      documentId: documentComments.documentId,
      author: { id: author.id, name: author.name, kind: author.kind },
      body: documentComments.body,
      createdAt: documentComments.createdAt,
      editedAt: documentComments.editedAt
    })
    .from(documentComments)
    .leftJoin(author, eq(author.id, documentComments.authorId))

  type Row = Awaited<ReturnType<ReturnType<typeof select>['where']>>[number]
  const toComment = ({ createdAt, editedAt, ...row }: Row): DocComment =>
    ({ ...row, createdAt: createdAt.getTime(), editedAt: editedAt?.getTime() ?? null })

  const byId = async (id: string) => {
    const [row] = await select().where(eq(documentComments.id, id)).limit(1)
    return row && toComment(row)
  }

  return {
    async list(documentId) {
      const rows = await select().where(eq(documentComments.documentId, documentId))
        .orderBy(asc(documentComments.createdAt), asc(sql`document_comments.rowid`))
      return rows.map(toComment)
    },

    async find(documentId, id) {
      const [row] = await select().where(and(eq(documentComments.documentId, documentId), eq(documentComments.id, id))).limit(1)
      return row && toComment(row)
    },

    async create({ id, documentId, authorId, body, at }) {
      try {
        await db.insert(documentComments).values({ id, documentId, authorId, body, createdAt: new Date(at) })
      } catch (error) {
        if (isForeignKeyViolation(error)) {
          return undefined
        }
        throw error
      }
      return byId(id)
    },

    async edit(id, authorId, body, at) {
      const result = await db.update(documentComments).set({ body, editedAt: new Date(at) })
        .where(and(eq(documentComments.id, id), eq(documentComments.authorId, authorId)))
      return result.rowsAffected > 0 ? byId(id) : undefined
    },

    async delete(id, authorId) {
      const result = await db.delete(documentComments).where(and(eq(documentComments.id, id), eq(documentComments.authorId, authorId)))
      return result.rowsAffected > 0
    }
  }
}
