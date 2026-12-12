import { and, asc, desc, eq, getTableColumns, inArray, isNotNull, isNull, lt, sql } from 'drizzle-orm'
import type { Db } from '#layers/core/server/db/client'
import { labels, teams } from '../../../workspace/server/db/schema'
import { issueActivity, issueLabels, issues } from '../db/schema'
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

/**
 * The project, if it belongs to the workspace of `teamId` (a value or the issues row's
 * own column), else null. Spelled out because Drizzle renders columns unqualified.
 */
const workspaceProject = (projectId: string | null, teamId: string | ReturnType<typeof sql>) => projectId === null
  ? null
  : sql`(SELECT p.id FROM projects p JOIN teams t ON t.workspace_id = p.workspace_id WHERE p.id = ${projectId} AND t.id = ${teamId})`

/**
 * The milestone, if it belongs to `project` (a project expression, or the issues row's own
 * column for an unchanged project), else null.
 */
const projectMilestone = (milestoneId: string | null, project: ReturnType<typeof sql> | null) => milestoneId === null || project === null
  ? null
  : sql`(SELECT m.id FROM project_milestones m WHERE m.id = ${milestoneId} AND m.project_id = ${project})`

const toRecord = ({ createdAt, updatedAt, deletedAt, ...row }: IssueRow, labelIds: string[]): IssueRecord => ({
  ...row,
  labelIds,
  createdAt: createdAt.getTime(),
  updatedAt: updatedAt.getTime(),
  deletedAt: deletedAt?.getTime() ?? null
})

export function createIssueRepository(db: Db): IssueRepository {
  /** The rows as records, each with its label ids in label-name order. */
  async function withLabels(rows: IssueRow[]): Promise<IssueRecord[]> {
    if (rows.length === 0) {
      return []
    }
    const links = await db.select({ issueId: issueLabels.issueId, labelId: issueLabels.labelId })
      .from(issueLabels)
      .innerJoin(labels, eq(labels.id, issueLabels.labelId))
      .where(inArray(issueLabels.issueId, rows.map(row => row.id)))
      .orderBy(sql`lower(${labels.name})`, asc(labels.id))
    const byIssue = new Map<string, string[]>()
    for (const { issueId, labelId } of links) {
      byIssue.set(issueId, [...byIssue.get(issueId) ?? [], labelId])
    }
    return rows.map(row => toRecord(row, byIssue.get(row.id) ?? []))
  }

  /** Re-reads one issue through `columns`, so writes return the same shape as reads. */
  async function byId(id: string) {
    const [record] = await withLabels(await db.select(columns).from(issues).where(eq(issues.id, id)).limit(1))
    return record
  }

  /**
   * Statements that set exactly these labels on the issue. They are copied from the
   * labels of the issue's workspace, so a label deleted meanwhile is skipped rather than
   * failing the write, and another workspace's label is never attached.
   */
  const setLabels = (tx: Pick<Db, 'delete' | 'insert' | 'select'>, issueId: string, labelIds: readonly string[]) => {
    const issueWorkspace = sql`(SELECT t.workspace_id FROM teams t JOIN issues i ON i.team_id = t.id WHERE i.id = ${issueId})`
    return [
      tx.delete(issueLabels).where(eq(issueLabels.issueId, issueId)),
      ...labelIds.length > 0
        ? [tx.insert(issueLabels).select(tx
            .select({ issueId: sql<string>`${issueId}`.as('issue_id'), labelId: labels.id })
            .from(labels)
            .where(and(inArray(labels.id, [...labelIds]), eq(labels.workspaceId, issueWorkspace))))]
        : []
    ]
  }

  return {
    async listByTeam(teamId) {
      return withLabels(await db.select(columns).from(issues).where(and(eq(issues.teamId, teamId), isNull(issues.deletedAt))))
    },

    async listByProject(projectId, teamIds) {
      if (teamIds.length === 0) {
        return []
      }
      return withLabels(await db.select(columns).from(issues)
        .where(and(eq(issues.projectId, projectId), inArray(issues.teamId, teamIds), isNull(issues.deletedAt))))
    },

    async listDeleted(teamIds) {
      if (teamIds.length === 0) {
        return []
      }
      return withLabels(await db.select(columns).from(issues)
        .where(and(inArray(issues.teamId, teamIds), isNotNull(issues.deletedAt)))
        .orderBy(desc(issues.deletedAt), desc(issues.number)))
    },

    async listParentLinks(teamId) {
      const rows = await db.select({ id: issues.id, number: issues.number, parentId: issues.parentId, deletedAt: issues.deletedAt })
        .from(issues).where(eq(issues.teamId, teamId))
      return rows.map(({ deletedAt, ...link }) => ({ ...link, deleted: deletedAt !== null }))
    },

    async findByNumber(teamId, number) {
      const [record] = await withLabels(await db.select(columns).from(issues).where(and(eq(issues.teamId, teamId), eq(issues.number, number))).limit(1))
      return record
    },

    async create({ labelIds, projectId, ...input }) {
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
          projectId: workspaceProject(projectId, input.teamId),
          number: sql`(SELECT ${teams.issueCounter} FROM ${teams} WHERE ${teams.id} = ${input.teamId})`
        }),
        ...setLabels(db, input.id, labelIds)
      ])
      return (await byId(input.id))!
    },

    async update(id, { labelIds, projectId, milestoneId, ...patch }, { actorId, changes }) {
      // Explicit ms timestamps: the column default only has second precision.
      const now = new Date()
      // One transaction: the change and its activity land together, and only while the
      // issue is out of the trash (a delete may have landed since the use-case checked).
      const project = projectId === undefined ? undefined : workspaceProject(projectId, sql`issues.team_id`)
      const updated = await db.transaction(async (tx) => {
        const [row] = await tx.update(issues)
          .set({
            ...patch,
            ...project !== undefined && { projectId: project },
            // The right-hand side sees the row as it was, so an unchanged project is the column.
            ...milestoneId !== undefined && { milestoneId: projectMilestone(milestoneId, project === undefined ? sql`issues.project_id` : project) },
            updatedAt: now
          })
          .where(and(eq(issues.id, id), isNull(issues.deletedAt)))
          .returning({ id: issues.id, projectId: issues.projectId, milestoneId: issues.milestoneId })
        if (!row) {
          return false
        }
        let attached: Set<string> | undefined
        if (labelIds) {
          for (const statement of setLabels(tx, id, labelIds)) {
            await statement
          }
          const links = await tx.select({ labelId: issueLabels.labelId }).from(issueLabels).where(eq(issueLabels.issueId, id))
          attached = new Set(links.map(link => link.labelId))
        }
        // Record what was stored, not what was asked for: a project that isn't the workspace's
        // (say, deleted meanwhile) was stored as none, and a label deleted meanwhile was skipped.
        const stored = { project: row.projectId, milestone: row.milestoneId } as const
        const recorded = changes
          .map(change => change.field === 'project' || change.field === 'milestone' ? { ...change, to: stored[change.field] } : change)
          .filter(change => (change.field !== 'project' && change.field !== 'milestone') || change.from !== change.to)
          .filter(change => change.field !== 'label' || change.to === null || attached?.has(change.to))
        if (recorded.length) {
          await tx.insert(issueActivity).values(recorded.map(change => ({ ...change, id: crypto.randomUUID(), issueId: id, actorId, createdAt: now })))
        }
        return true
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
      // Comments, activity and labels go with it (ON DELETE CASCADE); sub-issues lose the parent.
      // An archived team's trash can't be restored, so it waits until the team is unarchived.
      const rows = await db.delete(issues)
        .where(and(
          isNotNull(issues.deletedAt),
          lt(issues.deletedAt, new Date(cutoff)),
          sql`${issues.teamId} NOT IN (SELECT id FROM teams WHERE archived_at IS NOT NULL)`
        ))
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
