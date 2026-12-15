import { and, eq, inArray, isNull } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
import type { Db } from '#layers/core/server/db/client'
import { agentSessions } from '#layers/agents/server/db/schema'
import { FINAL_SESSION_STATES } from '#layers/agents/shared/sessions'
import type { KnbunConfig } from '../domain/knbun-json'
import type { CodingSessionRecord, CodingSessionRepository } from '../domain/ports'
import { codingSessions } from '../db/schema'

export function createCodingSessionRepository(db: Db): CodingSessionRepository {
  const c = codingSessions
  const select = (where: SQL | undefined) => db.select({ row: c, sessionState: agentSessions.state })
    .from(c).innerJoin(agentSessions, eq(agentSessions.id, c.sessionId)).where(where)
    .then(rows => rows.map(({ row: { config, ...row }, sessionState }): CodingSessionRecord => ({ ...row, config: JSON.parse(config) as KnbunConfig, sessionState })))

  return {
    async insert({ config, ...row }) {
      const rows = await db.insert(c).values({ ...row, config: JSON.stringify(config) }).onConflictDoNothing().returning({ id: c.sessionId })
      return rows.length === 1
    },

    find: sessionId => select(eq(c.sessionId, sessionId)).then(([row]) => row),

    openForIssue: issueId => select(and(eq(c.issueId, issueId), isNull(c.endedAt))),

    openOfEndedSessions: () => select(and(isNull(c.endedAt), inArray(agentSessions.state, [...FINAL_SESSION_STATES]))),

    async markSetupDone(sessionId, at) {
      await db.update(c).set({ setupAt: at }).where(eq(c.sessionId, sessionId))
    },

    async setPrUrl(sessionId, prUrl) {
      await db.update(c).set({ prUrl }).where(eq(c.sessionId, sessionId))
    },

    async markEnded(sessionId, at) {
      const rows = await db.update(c).set({ endedAt: at }).where(and(eq(c.sessionId, sessionId), isNull(c.endedAt))).returning({ id: c.sessionId })
      return rows.length === 1
    }
  }
}
