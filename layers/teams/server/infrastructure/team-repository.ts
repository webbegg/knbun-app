import { and, asc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm'
import type { Db } from '#layers/core/server/db/client'
// Relative import on purpose, like the schema files: drizzle-kit loads them without Nuxt aliases.
import { teamMembers, teams, workflowStates } from '../../../workspace/server/db/schema'
import type { TeamSummary } from '../../shared/teams'
import type { TeamRepository } from '../domain/ports'

const isUniqueViolation = (error: unknown) =>
  error instanceof Error && /UNIQUE constraint failed/i.test(`${error.message} ${(error.cause as Error | undefined)?.message ?? ''}`)

export function createTeamRepository(db: Db): TeamRepository {
  async function withMembers(rows: { id: string, name: string, key: string, archivedAt: Date | null }[]): Promise<TeamSummary[]> {
    if (rows.length === 0) {
      return []
    }
    const members = await db.select().from(teamMembers)
      .where(inArray(teamMembers.teamId, rows.map(r => r.id)))
      .orderBy(asc(teamMembers.userId))
    return rows.map(({ archivedAt, ...team }) => ({
      ...team,
      archived: archivedAt !== null,
      memberIds: members.filter(m => m.teamId === team.id).map(m => m.userId)
    }))
  }

  const select = () => db.select({ id: teams.id, name: teams.name, key: teams.key, archivedAt: teams.archivedAt }).from(teams)

  return {
    async list(workspaceId) {
      return withMembers(await select().where(eq(teams.workspaceId, workspaceId)).orderBy(asc(teams.name), asc(teams.key)))
    },

    async findByKey(workspaceId, key) {
      const [team] = await withMembers(await select().where(and(eq(teams.workspaceId, workspaceId), eq(teams.key, key))).limit(1))
      return team
    },

    async create({ workspaceId, team, creatorId, states }) {
      try {
        await db.batch([
          db.insert(teams).values({ ...team, workspaceId }),
          db.insert(teamMembers).values({ teamId: team.id, userId: creatorId }),
          db.insert(workflowStates).values(states.map((state, position) => ({
            ...state, id: crypto.randomUUID(), teamId: team.id, position
          })))
        ])
        return true
      } catch (error) {
        if (isUniqueViolation(error)) {
          return false
        }
        throw error
      }
    },

    async rename(teamId, name) {
      await db.update(teams).set({ name }).where(and(eq(teams.id, teamId), isNull(teams.archivedAt)))
    },

    async archive(workspaceId, teamId, at) {
      // One statement, so two teams archived at once can't leave the workspace with none.
      const result = await db.run(sql`UPDATE teams SET archived_at = ${at}
        WHERE id = ${teamId} AND archived_at IS NULL
          AND EXISTS (SELECT 1 FROM teams other
            WHERE other.workspace_id = ${workspaceId} AND other.id <> ${teamId} AND other.archived_at IS NULL)`)
      if (result.rowsAffected > 0) {
        return 'archived'
      }
      const [row] = await db.select({ archivedAt: teams.archivedAt }).from(teams).where(eq(teams.id, teamId))
      return row?.archivedAt ? 'already' : 'last'
    },

    async unarchive(teamId) {
      const result = await db.update(teams).set({ archivedAt: null })
        .where(and(eq(teams.id, teamId), isNotNull(teams.archivedAt)))
      return result.rowsAffected > 0
    },

    async addMember(workspaceId, teamId, userId) {
      // Guarded in the statement, so someone removed from the workspace meanwhile isn't added back.
      // Archived meanwhile: nobody joins.
      await db.run(sql`INSERT INTO team_members (team_id, user_id)
        SELECT ${teamId}, ${userId}
        WHERE EXISTS (SELECT 1 FROM workspace_members WHERE workspace_id = ${workspaceId} AND user_id = ${userId})
          AND EXISTS (SELECT 1 FROM teams WHERE id = ${teamId} AND archived_at IS NULL)
        ON CONFLICT DO NOTHING`)
      const [row] = await db.select().from(teamMembers)
        .where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.userId, userId))).limit(1)
      return row !== undefined
    },

    async removeMember(teamId, userId, actorId, at) {
      // An assignee must be in the issue's team, so their issues there are unassigned, but
      // only if this call takes them off it: each statement checks they are still in the
      // team, and the DELETE runs last. Someone already off it (e.g. a deleted agent still
      // assigned) is left alone. One transaction, so a racing second call finds them gone.
      // An archived team is frozen, even if it was archived a moment ago.
      const inTeam = sql`EXISTS (SELECT 1 FROM team_members WHERE team_id = ${teamId} AND user_id = ${userId})
        AND EXISTS (SELECT 1 FROM teams WHERE id = ${teamId} AND archived_at IS NULL)`
      const results = await db.batch([
        db.run(sql`INSERT INTO issue_activity (id, issue_id, actor_id, field, from_value, to_value, created_at)
          SELECT lower(hex(randomblob(16))), id, ${actorId}, 'assignee', ${userId}, NULL, ${at}
          FROM issues WHERE team_id = ${teamId} AND assignee_id = ${userId} AND ${inTeam}`),
        db.run(sql`UPDATE issues SET assignee_id = NULL, updated_at = ${at}
          WHERE team_id = ${teamId} AND assignee_id = ${userId} AND ${inTeam}`),
        db.run(sql`DELETE FROM team_members WHERE team_id = ${teamId} AND user_id = ${userId} AND ${inTeam}`)
      ])
      return results[2].rowsAffected > 0
    }
  }
}
