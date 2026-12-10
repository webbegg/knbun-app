import { and, asc, eq } from 'drizzle-orm'
import type { Db } from '#layers/core/server/db/client'
import type { IssueComment } from '../../shared/types'
import { issueComments } from '../db/schema'
import type { CommentRepository } from '../domain/ports'

const toComment = ({ issueId: _, createdAt, updatedAt, ...row }: typeof issueComments.$inferSelect): IssueComment => ({
  ...row,
  createdAt: createdAt.getTime(),
  updatedAt: updatedAt.getTime()
})

export function createCommentRepository(db: Db): CommentRepository {
  return {
    async listByIssue(issueId) {
      const rows = await db.select().from(issueComments)
        .where(eq(issueComments.issueId, issueId))
        .orderBy(asc(issueComments.createdAt))
      return rows.map(toComment)
    },

    async find(issueId, commentId) {
      const [row] = await db.select().from(issueComments)
        .where(and(eq(issueComments.issueId, issueId), eq(issueComments.id, commentId)))
        .limit(1)
      return row && toComment(row)
    },

    async create(input) {
      // Explicit ms timestamps: the column default only has second precision.
      const now = new Date()
      const [row] = await db.insert(issueComments).values({ ...input, createdAt: now, updatedAt: now }).returning()
      return toComment(row!)
    },

    async update(commentId, body) {
      const [row] = await db.update(issueComments)
        .set({ body, updatedAt: new Date() })
        .where(eq(issueComments.id, commentId))
        .returning()
      return row && toComment(row)
    },

    async delete(commentId) {
      await db.delete(issueComments).where(eq(issueComments.id, commentId))
    }
  }
}
