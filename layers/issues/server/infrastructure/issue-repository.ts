import { and, asc, eq, sql } from 'drizzle-orm'
import type { Db } from '#layers/core/server/db/client'
import { issueActivity, issues } from '../db/schema'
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

    listParentLinks(teamId) {
      return db.select({ id: issues.id, parentId: issues.parentId }).from(issues).where(eq(issues.teamId, teamId))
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

    async update(id, patch, { actorId, changes }) {
      // Explicit ms timestamps: the column default only has second precision.
      const now = new Date()
      const updateRow = db.update(issues)
        .set({ ...patch, updatedAt: now })
        .where(eq(issues.id, id))
        .returning()
      // A batch runs as one transaction: the change and its activity land together.
      const [rows] = changes.length
        ? await db.batch([
            updateRow,
            db.insert(issueActivity).values(changes.map(change => ({ ...change, id: crypto.randomUUID(), issueId: id, actorId, createdAt: now })))
          ])
        : [await updateRow]
      const row = rows[0]
      return row && toRecord(row)
    },

    async listActivity(issueId) {
      const rows = await db.select().from(issueActivity)
        .where(eq(issueActivity.issueId, issueId))
        .orderBy(asc(issueActivity.createdAt))
      return rows.map(({ issueId: _, createdAt, ...row }) => ({ ...row, createdAt: createdAt.getTime() }))
    }
  }
}
