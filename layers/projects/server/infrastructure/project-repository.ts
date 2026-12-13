import { and, eq, sql } from 'drizzle-orm'
import type { Db } from '#layers/core/server/db/client'
import { nameKey } from '#layers/core/shared/names'
// Relative imports on purpose, like the schema files: drizzle-kit loads them without Nuxt aliases.
import { projectMembers, projects } from '../../../workspace/server/db/schema'
import type { ProjectHealth, ProjectSummary } from '../../shared/projects'
import type { ProjectRepository } from '../domain/ports'
import { unlessTaken } from './unique'

/**
 * How many of the project's live issues in these teams have a status of `types`.
 * Spelled out: Drizzle renders columns unqualified, and inside the subquery "id" would be the issue's.
 */
function issueCount(teamIds: string[], types: string[]) {
  if (teamIds.length === 0) {
    return sql<number>`0`
  }
  return sql<number>`(SELECT count(*) FROM issues i JOIN workflow_states s ON s.id = i.state_id
    WHERE i.project_id = projects.id AND i.deleted_at IS NULL
      AND i.team_id IN (${sql.join(teamIds.map(id => sql`${id}`), sql`, `)})
      AND s.type IN (${sql.join(types.map(type => sql`${type}`), sql`, `)}))`
}

/** The latest update's `column`, or null. Spelled out for the same reason as issueCount. */
const latestUpdate = <T>(column: 'health' | 'created_at') =>
  sql<T | null>`(SELECT u.${sql.raw(column)} FROM project_updates u WHERE u.project_id = projects.id
    ORDER BY u.created_at DESC, u.rowid DESC LIMIT 1)`

/** Its members' ids as a JSON array, in the order they were added. */
const memberIds = sql<string>`(SELECT json_group_array(user_id) FROM (SELECT pm.user_id FROM project_members pm
  WHERE pm.project_id = projects.id ORDER BY pm.created_at, pm.rowid))`

export function createProjectRepository(db: Db): ProjectRepository {
  const select = (teamIds: string[]) => db
    .select({
      id: projects.id,
      name: projects.name,
      status: projects.status,
      leadId: projects.leadId,
      targetDate: projects.targetDate,
      repoUrl: projects.repoUrl,
      description: projects.description,
      createdAt: projects.createdAt,
      completed: issueCount(teamIds, ['completed']),
      total: issueCount(teamIds, ['backlog', 'unstarted', 'started', 'completed']),
      health: latestUpdate<ProjectHealth>('health'),
      lastUpdateAt: latestUpdate<number>('created_at'),
      memberIds
    })
    .from(projects)

  type Row = Awaited<ReturnType<typeof select>>[number]
  const toSummary = ({ completed, total, createdAt, memberIds, ...row }: Row): ProjectSummary =>
    ({ ...row, createdAt: createdAt.getTime(), progress: { completed, total }, memberIds: JSON.parse(memberIds) as string[] })

  return {
    async list(workspaceId, teamIds) {
      const rows = await select(teamIds).where(eq(projects.workspaceId, workspaceId)).orderBy(sql`lower(${projects.name})`)
      return rows.map(toSummary)
    },

    async find(workspaceId, id, teamIds) {
      const [row] = await select(teamIds).where(and(eq(projects.workspaceId, workspaceId), eq(projects.id, id))).limit(1)
      return row && toSummary(row)
    },

    async create(workspaceId, { id, name, description, status, leadId, targetDate }, max) {
      // One statement, so concurrent creates can't both pass the count and go over the cap.
      let inserted = 0
      const ok = await unlessTaken(async () => {
        const result = await db.run(sql`INSERT INTO projects (id, workspace_id, name, name_key, description, status, lead_id, target_date)
          SELECT ${id}, ${workspaceId}, ${name}, ${nameKey(name)}, ${description}, ${status}, ${leadId}, ${targetDate}
          WHERE (SELECT count(*) FROM projects WHERE workspace_id = ${workspaceId}) < ${max}`)
        inserted = result.rowsAffected
      })
      return !ok ? 'taken' : inserted > 0 ? 'created' : 'full'
    },

    update(id, patch) {
      const key = patch.name === undefined ? {} : { nameKey: nameKey(patch.name) }
      return unlessTaken(() => db.update(projects).set({ ...patch, ...key, updatedAt: new Date() }).where(eq(projects.id, id)))
    },

    async delete(id) {
      // Its issues stay, with no project (ON DELETE SET NULL).
      await db.delete(projects).where(eq(projects.id, id))
    },

    async addMember(workspaceId, projectId, userId) {
      // Membership is checked in the INSERT, so someone removed meanwhile can't be added.
      const inWorkspace = sql`EXISTS (SELECT 1 FROM workspace_members WHERE workspace_id = ${workspaceId} AND user_id = ${userId})`
      await db.run(sql`INSERT OR IGNORE INTO project_members (project_id, user_id)
        SELECT ${projectId}, ${userId} WHERE ${inWorkspace}`)
      // Still a member too: a row left over from before they left must not count as added.
      const [row] = await db.select({ userId: projectMembers.userId }).from(projectMembers)
        .where(and(eq(projectMembers.projectId, projectId), eq(projectMembers.userId, userId), inWorkspace)).limit(1)
      return row !== undefined
    },

    async removeMember(projectId, userId) {
      await db.delete(projectMembers).where(and(eq(projectMembers.projectId, projectId), eq(projectMembers.userId, userId)))
    }
  }
}
