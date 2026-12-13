import { and, asc, eq, inArray, isNull } from 'drizzle-orm'
import type { Db } from '#layers/core/server/db/client'
import { apiTokens } from '../db/schema'
import type { TokenRepository } from '../domain/ports'

export function createTokenRepository(db: Db): TokenRepository {
  return {
    async create({ createdAt, expiresAt, ...token }) {
      await db.insert(apiTokens).values({ ...token, createdAt: new Date(createdAt), expiresAt: expiresAt === undefined ? null : new Date(expiresAt) })
    },

    async findActiveByHash(tokenHash) {
      const [row] = await db
        .select({ id: apiTokens.id, userId: apiTokens.userId, lastUsedAt: apiTokens.lastUsedAt, sessionId: apiTokens.sessionId, expiresAt: apiTokens.expiresAt })
        .from(apiTokens)
        .where(and(eq(apiTokens.tokenHash, tokenHash), isNull(apiTokens.revokedAt)))
        .limit(1)
      return row && { ...row, lastUsedAt: row.lastUsedAt?.getTime() ?? null, expiresAt: row.expiresAt?.getTime() ?? null }
    },

    async markUsed(id, at) {
      await db.update(apiTokens).set({ lastUsedAt: new Date(at) }).where(eq(apiTokens.id, id))
    },

    async listForUsers(userIds) {
      if (userIds.length === 0) {
        return []
      }
      const rows = await db
        .select({
          id: apiTokens.id,
          userId: apiTokens.userId,
          name: apiTokens.name,
          prefix: apiTokens.prefix,
          createdAt: apiTokens.createdAt,
          lastUsedAt: apiTokens.lastUsedAt
        })
        .from(apiTokens)
        .where(and(inArray(apiTokens.userId, [...userIds]), isNull(apiTokens.revokedAt), isNull(apiTokens.sessionId)))
        .orderBy(asc(apiTokens.createdAt))
      return rows.map(row => ({ ...row, createdAt: row.createdAt.getTime(), lastUsedAt: row.lastUsedAt?.getTime() ?? null }))
    },

    async revokeForSession(sessionId, at) {
      await db.update(apiTokens).set({ revokedAt: new Date(at) }).where(and(eq(apiTokens.sessionId, sessionId), isNull(apiTokens.revokedAt)))
    },

    async revoke(id, userId, at) {
      const rows = await db
        .update(apiTokens)
        .set({ revokedAt: new Date(at) })
        .where(and(eq(apiTokens.id, id), eq(apiTokens.userId, userId), isNull(apiTokens.revokedAt)))
        .returning({ id: apiTokens.id })
      return rows.length > 0
    }
  }
}
