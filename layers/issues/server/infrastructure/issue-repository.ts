import { and, asc, desc, eq, getTableColumns, inArray, isNotNull, isNull, lt, sql } from 'drizzle-orm'
import type { Db } from '#layers/core/server/db/client'
import { teams } from '../../../workspace/server/db/schema'
import { issueActivity, issues } from '../db/schema'
import type { IssueRecord, IssueRepository } from '../domain/ports'

/**
 * The stored parent, unless that parent is in the trash: then the issue reads as top-level.
 * Spelled out in SQL because Drizzle renders columns unqualified, which inside the
 * subquery would mean the parent's own parent_id.
 */
const liveParentId = sql<string | null>`CASE WHEN EXISTS (
  SELECT 1 FROM issues AS parent WHERE parent.id = issues.parent_id AND parent.deleted_at IS NULL
) THEN issues.parent_id END`.as('parent_id')

const columns = { ...getTableColumns(issues), parentId: liveParentId }

type IssueRow = typeof issues.$inferSelect

const toRecord = ({ createdAt, updatedAt, deletedAt, ...row }: IssueRow): IssueRecord => ({
  ...row,
  createdAt: createdAt.getTime(),
  updatedAt: updatedAt.getTime(),
  deletedAt: deletedAt?.getTime() ?? null
})

export function createIssueRepository(db: Db): IssueRepository {
  /** Re-reads one issue through `columns`, so writes return the same shape as reads. */
  async function byId(id: string) {
    const [row] = await db.select(columns).from(issues).where(eq(issues.id, id)).limit(1)
    return row && toRecord(row)
  }

  return {
    async listByTeam(teamId) {
      const rows = await db.select(columns).from(issues).where(and(eq(issues.teamId, teamId), isNull(issues.deletedAt)))
      return rows.map(toRecord)
    },

    async listDeleted(teamIds) {
      if (teamIds.length === 0) {
        return []
      }
      const rows = await db.select(columns).from(issues)
        .where(and(inArray(issues.teamId, teamIds), isNotNull(issues.deletedAt)))
        .orderBy(desc(issues.deletedAt), desc(issues.number))
      return rows.map(toRecord)
    },

    async listParentLinks(teamId) {
      const rows = await db.select({ id: issues.id, number: issues.number, parentId: issues.parentId, deletedAt: issues.deletedAt })
        .from(issues).where(eq(issues.teamId, teamId))
      return rows.map(({ deletedAt, ...link }) => ({ ...link, deleted: deletedAt !== null }))
    },

    async findByNumber(teamId, number) {
      const [row] = await db.select(columns).from(issues).where(and(eq(issues.teamId, teamId), eq(issues.number, number))).limit(1)
      return row && toRecord(row)
    },

    async create(input) {
      // One transaction: bump the team's counter, then take it as the number. The counter
      // only grows, so numbers of deleted (even purged) issues are never handed out again.
      // It also never falls behind the numbers in use (say, rows written by older code),
      // so it can't get stuck on the unique (team_id, number) index, which backs this up.
      await db.batch([
        db.update(teams).set({
          issueCounter: sql`max(${teams.issueCounter}, (SELECT coalesce(max(${issues.number}), 0) FROM ${issues} WHERE ${issues.teamId} = ${input.teamId})) + 1`
        }).where(eq(teams.id, input.teamId)),
        db.insert(issues).values({
          ...input,
          number: sql`(SELECT ${teams.issueCounter} FROM ${teams} WHERE ${teams.id} = ${input.teamId})`
        })
      ])
      return (await byId(input.id))!
    },

    async update(id, patch, { actorId, changes }) {
      // Explicit ms timestamps: the column default only has second precision.
      const now = new Date()
      // One transaction: the change and its activity land together, and only while the
      // issue is out of the trash (a delete may have landed since the use-case checked).
      const updated = await db.transaction(async (tx) => {
        const [row] = await tx.update(issues)
          .set({ ...patch, updatedAt: now })
          .where(and(eq(issues.id, id), isNull(issues.deletedAt)))
          .returning({ id: issues.id })
        if (row && changes.length) {
          await tx.insert(issueActivity).values(changes.map(change => ({ ...change, id: crypto.randomUUID(), issueId: id, actorId, createdAt: now })))
        }
        return !!row
      })
      return updated ? byId(id) : undefined
    },

    async trash(id, actorId) {
      const [row] = await db.update(issues)
        .set({ deletedAt: new Date(), deletedBy: actorId })
        .where(and(eq(issues.id, id), isNull(issues.deletedAt)))
        .returning({ id: issues.id })
      return row && byId(id)
    },

    async restore(id) {
      const [row] = await db.update(issues)
        .set({ deletedAt: null, deletedBy: null })
        .where(and(eq(issues.id, id), isNotNull(issues.deletedAt)))
        .returning({ id: issues.id })
      return row && byId(id)
    },

    async purgeDeletedBefore(cutoff) {
      // Comments and activity go with it (ON DELETE CASCADE); sub-issues lose the parent.
      const rows = await db.delete(issues)
        .where(and(isNotNull(issues.deletedAt), lt(issues.deletedAt, new Date(cutoff))))
        .returning({ id: issues.id })
      return rows.length
    },

    async listActivity(issueId) {
      const rows = await db.select().from(issueActivity)
        .where(eq(issueActivity.issueId, issueId))
        .orderBy(asc(issueActivity.createdAt))
      return rows.map(({ issueId: _, createdAt, ...row }) => ({ ...row, createdAt: createdAt.getTime() }))
    }
  }
}
