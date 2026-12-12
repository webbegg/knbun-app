import { and, eq, gt, isNull, ne, sql } from 'drizzle-orm'
import type { Db } from '#layers/core/server/db/client'
import { emailVerifications, users } from '../db/schema'
import type { EmailVerificationRepository } from '../domain/ports'

const DAY_MS = 24 * 60 * 60 * 1000

export function createEmailVerificationRepository(db: Db): EmailVerificationRepository {
  return {
    async create({ id, userId, purpose = 'verify', email, tokenHash, createdAt, expiresAt }, { cooldownMs, perDay }) {
      // One statement, so the limits are checked and the row written atomically.
      const result = await db.run(sql`
        INSERT INTO email_verifications (id, user_id, purpose, email, token_hash, created_at, expires_at)
        SELECT ${id}, ${userId}, ${purpose}, ${email}, ${tokenHash}, ${createdAt}, ${expiresAt}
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
        .select({ id: emailVerifications.id, userId: emailVerifications.userId, purpose: emailVerifications.purpose, email: emailVerifications.email, expiresAt: emailVerifications.expiresAt, usedAt: emailVerifications.usedAt })
        .from(emailVerifications)
        .where(eq(emailVerifications.tokenHash, tokenHash))
        .limit(1)
      return row && { ...row, expiresAt: row.expiresAt.getTime(), usedAt: row.usedAt?.getTime() ?? null }
    },

    async retireChanges(userId, exceptId, at) {
      await db.update(emailVerifications)
        .set({ usedAt: new Date(at) })
        .where(and(
          eq(emailVerifications.userId, userId),
          eq(emailVerifications.purpose, 'change'),
          isNull(emailVerifications.usedAt),
          ne(emailVerifications.id, exceptId)
        ))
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
    },

    async applyChange(id, at) {
      return db.transaction(async (tx) => {
        const [link] = await tx.select({ userId: emailVerifications.userId, email: emailVerifications.email })
          .from(emailVerifications)
          .where(and(
            eq(emailVerifications.id, id),
            eq(emailVerifications.purpose, 'change'),
            isNull(emailVerifications.usedAt),
            gt(emailVerifications.expiresAt, new Date(at))
          ))
        if (!link) {
          return false
        }
        // Agents have no address of their own to change, whatever row says otherwise.
        const [account] = await tx.select({ email: users.email }).from(users)
          .where(and(eq(users.id, link.userId), eq(users.kind, 'human')))
        if (!account) {
          return false
        }
        // Retire the link only if it is still unused: of simultaneous uses, one wins.
        const [used] = await tx.update(emailVerifications)
          .set({ usedAt: new Date(at) })
          .where(and(eq(emailVerifications.id, id), isNull(emailVerifications.usedAt)))
          .returning({ id: emailVerifications.id })
        if (!used) {
          return false
        }
        const [moved] = await tx.update(users)
          .set({ email: link.email, emailVerifiedAt: new Date(at) })
          .where(and(
            eq(users.id, link.userId),
            sql`NOT EXISTS (SELECT 1 FROM users u WHERE u.email = ${link.email} AND u.id <> ${link.userId})`
          ))
          .returning({ id: users.id })
        if (!moved) {
          // Taken meanwhile: the link stays used, so the person asks again for a free address.
          return 'taken'
        }
        // Older links (to the old address, or for other new ones) must not undo this.
        await tx.update(emailVerifications)
          .set({ usedAt: new Date(at) })
          .where(and(eq(emailVerifications.userId, link.userId), isNull(emailVerifications.usedAt)))
        return { previousEmail: account.email }
      })
    }
  }
}
