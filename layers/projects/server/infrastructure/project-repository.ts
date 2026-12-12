import { and, eq, sql } from 'drizzle-orm'
import type { Db } from '#layers/core/server/db/client'
import { nameKey } from '#layers/core/shared/names'
// Relative imports on purpose, like the schema files: drizzle-kit loads them without Nuxt aliases.
import { projects } from '../../../workspace/server/db/schema'
import type { ProjectHealth, ProjectSummary } from '../../shared/projects'
import type { ProjectRepository } from '../domain/ports'

const isUniqueViolation = (error: unknown) =>
  error instanceof Error && /UNIQUE constraint failed/i.test(`${error.message} ${(error.cause as Error | undefined)?.message ?? ''}`)

/** Runs a write that may hit the unique name index: false if it did. */
async function unlessTaken(write: () => Promise<unknown>): Promise<boolean> {
  try {
    await write()
    return true
  } catch (error) {
    if (isUniqueViolation(error)) {
      return false
    }
    throw error
  }
}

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

export function createProjectRepository(db: Db): ProjectRepository {
  const select = (teamIds: string[]) => db
    .select({
      id: projects.id,
      name: projects.name,
      status: projects.status,
      leadId: projects.leadId,
      targetDate: projects.targetDate,
      description: projects.description,
      createdAt: projects.createdAt,
      completed: issueCount(teamIds, ['completed']),
      total: issueCount(teamIds, ['backlog', 'unstarted', 'started', 'completed']),
      health: latestUpdate<ProjectHealth>('health'),
      lastUpdateAt: latestUpdate<number>('created_at')
    })
    .from(projects)

  type Row = Awaited<ReturnType<typeof select>>[number]
  const toSummary = ({ completed, total, createdAt, ...row }: Row): ProjectSummary =>
    ({ ...row, createdAt: createdAt.getTime(), progress: { completed, total } })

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
    }
  }
}
