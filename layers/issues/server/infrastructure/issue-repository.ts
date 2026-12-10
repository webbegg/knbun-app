import { and, eq, sql } from 'drizzle-orm'
import type { Db } from '#layers/core/server/db/client'
import { issues } from '../db/schema'
import type { IssueRecord, IssueRepository } from '../domain/ports'

type IssueRow = typeof issues.$inferSelect

const toRecord = ({ createdAt, updatedAt, ...row }: IssueRow): IssueRecord => ({
  ...row,
  createdAt: createdAt.getTime(),
  updatedAt: updatedAt.getTime()
})

export function createIssueRepository(db: Db): IssueRepository {
  return {
    async listByTeam(teamId) {
      const rows = await db.select().from(issues).where(eq(issues.teamId, teamId))
      return rows.map(toRecord)
    },

    async findByNumber(teamId, number) {
      const [row] = await db.select().from(issues).where(and(eq(issues.teamId, teamId), eq(issues.number, number))).limit(1)
      return row && toRecord(row)
    },

    async create(input) {
      // One statement, so SQLite allocates the number atomically; the unique
      // (team_id, number) index backs this up.
      const [row] = await db.insert(issues).values({
        ...input,
        number: sql`(select coalesce(max(${issues.number}), 0) + 1 from ${issues} where ${issues.teamId} = ${input.teamId})`
      }).returning()
      return toRecord(row!)
    },

    async update(id, patch) {
      const [row] = await db.update(issues)
        .set({ ...patch, updatedAt: new Date() })
        .where(eq(issues.id, id))
        .returning()
      return row && toRecord(row)
    }
  }
}
