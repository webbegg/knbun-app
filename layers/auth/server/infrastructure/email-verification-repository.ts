import { and, eq, gt, isNull, sql } from 'drizzle-orm'
import type { Db } from '#layers/core/server/db/client'
import { emailVerifications, users } from '../db/schema'
import type { EmailVerificationRepository } from '../domain/ports'

const DAY_MS = 24 * 60 * 60 * 1000

export function createEmailVerificationRepository(db: Db): EmailVerificationRepository {
  return {
    async create({ id, userId, email, tokenHash, createdAt, expiresAt }, { cooldownMs, perDay }) {
      // One statement, so the limits are checked and the row written atomically.
      const result = await db.run(sql`
        INSERT INTO email_verifications (id, user_id, email, token_hash, created_at, expires_at)
        SELECT ${id}, ${userId}, ${email}, ${tokenHash}, ${createdAt}, ${expiresAt}
        WHERE NOT EXISTS (
          SELECT 1 FROM email_verifications v WHERE v.user_id = ${userId} AND v.created_at > ${createdAt - cooldownMs}
        ) AND (
          SELECT count(*) FROM email_verifications v WHERE v.user_id = ${userId} AND v.created_at > ${createdAt - DAY_MS}
        ) < ${perDay}`)
      return result.rowsAffected > 0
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

    async recent(userId, since) {
      const [row] = await db
        .select({ count: sql<number>`count(*)`, last: sql<number | null>`max(${emailVerifications.createdAt})` })
        .from(emailVerifications)
        .where(and(eq(emailVerifications.userId, userId), gt(emailVerifications.createdAt, new Date(since))))
      return { count: row?.count ?? 0, last: row?.last ?? undefined }
    },

    async consume(id, at) {
      return db.transaction(async (tx) => {
        // Verify the account only while the link is unused and the account still has the
        // address it went to. The subqueries spell out their table, because the UPDATE
        // writes users' columns unqualified.
        const [user] = await tx.update(users)
          .set({ emailVerifiedAt: sql`coalesce(${users.emailVerifiedAt}, ${at})` })
          .where(and(
            sql`${users.id} = (SELECT v.user_id FROM email_verifications v WHERE v.id = ${id} AND v.used_at IS NULL)`,
            sql`${users.email} = (SELECT v.email FROM email_verifications v WHERE v.id = ${id})`
          ))
          .returning({ id: users.id })
        if (!user) {
          return false
        }
        await tx.update(emailVerifications)
          .set({ usedAt: new Date(at) })
          .where(and(eq(emailVerifications.id, id), isNull(emailVerifications.usedAt)))
        return true
      })
    }
  }
}
