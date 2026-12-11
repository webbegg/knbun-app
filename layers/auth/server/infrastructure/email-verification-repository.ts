import { and, desc, eq, isNull, sql } from 'drizzle-orm'
import type { Db } from '#layers/core/server/db/client'
import { emailVerifications, users } from '../db/schema'
import type { EmailVerificationRepository } from '../domain/ports'

export function createEmailVerificationRepository(db: Db): EmailVerificationRepository {
  return {
    async create({ createdAt, expiresAt, ...link }) {
      await db.insert(emailVerifications).values({ ...link, createdAt: new Date(createdAt), expiresAt: new Date(expiresAt) })
    },

    async delete(id) {
      await db.delete(emailVerifications).where(eq(emailVerifications.id, id))
    },

    async findByHash(tokenHash) {
      const [row] = await db
        .select({ id: emailVerifications.id, userId: emailVerifications.userId, email: emailVerifications.email, expiresAt: emailVerifications.expiresAt, usedAt: emailVerifications.usedAt })
        .from(emailVerifications)
        .where(eq(emailVerifications.tokenHash, tokenHash))
        .limit(1)
      return row && { ...row, expiresAt: row.expiresAt.getTime(), usedAt: row.usedAt?.getTime() ?? null }
    },

    async lastCreatedAt(userId) {
      const [row] = await db
        .select({ createdAt: emailVerifications.createdAt })
        .from(emailVerifications)
        .where(eq(emailVerifications.userId, userId))
        .orderBy(desc(emailVerifications.createdAt))
        .limit(1)
      return row?.createdAt.getTime()
    },

    async consume(id, at) {
      return db.transaction(async (tx) => {
        const [link] = await tx.update(emailVerifications)
          .set({ usedAt: new Date(at) })
          .where(and(eq(emailVerifications.id, id), isNull(emailVerifications.usedAt)))
          .returning({ userId: emailVerifications.userId, email: emailVerifications.email })
        if (!link) {
          return false
        }
        // Only while the account still has the address the link went to.
        const [user] = await tx.update(users)
          .set({ emailVerifiedAt: sql`coalesce(${users.emailVerifiedAt}, ${at})` })
          .where(and(eq(users.id, link.userId), eq(users.email, link.email)))
          .returning({ id: users.id })
        if (!user) {
          tx.rollback()
        }
        return true
      }).catch((error: unknown) => {
        if (error instanceof Error && error.name === 'TransactionRollbackError') {
          return false
        }
        throw error
      })
    }
  }
}
