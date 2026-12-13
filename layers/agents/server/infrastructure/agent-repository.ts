import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm'
import type { Db } from '#layers/core/server/db/client'
import { apiTokens, users } from '#layers/auth/server/db/schema'
import { teamMembers, teams, workspaceMembers } from '#layers/workspace/server/db/schema'
import type { AgentRepository } from '../domain/ports'

export function createAgentRepository(db: Db): AgentRepository {
  const teamIdsOf = (workspaceId: string) =>
    db.select({ id: teams.id }).from(teams).where(eq(teams.workspaceId, workspaceId))

  return {
    async create(workspaceId, { id, name, createdAt }) {
      // Every team but archived ones: nobody joins those.
      const teamRows = await db.select({ id: teams.id }).from(teams)
        .where(and(eq(teams.workspaceId, workspaceId), isNull(teams.archivedAt)))
      // batch() runs as one implicit transaction: all rows land or none do.
      await db.batch([
        // The address is never used to log in (login refuses agents); it only fills the unique column.
        db.insert(users).values({ id, name, email: `${id}@agents.knbun.invalid`, passwordHash: '', kind: 'agent', createdAt: new Date(createdAt) }),
        db.insert(workspaceMembers).values({ workspaceId, userId: id, role: 'member' }),
        ...teamRows.map(team => db.insert(teamMembers).values({ teamId: team.id, userId: id }))
      ])
    },

    async listInWorkspace(workspaceId) {
      const rows = await db
        .select({ id: users.id, name: users.name, createdAt: users.createdAt })
        .from(users)
        .innerJoin(workspaceMembers, eq(workspaceMembers.userId, users.id))
        .where(and(eq(workspaceMembers.workspaceId, workspaceId), eq(users.kind, 'agent')))
        .orderBy(asc(users.createdAt))
      return rows.map(row => ({ ...row, createdAt: row.createdAt.getTime() }))
    },

    async isInWorkspace(workspaceId, agentId) {
      const [row] = await db
        .select({ id: users.id })
        .from(users)
        .innerJoin(workspaceMembers, eq(workspaceMembers.userId, users.id))
        .where(and(eq(workspaceMembers.workspaceId, workspaceId), eq(users.id, agentId), eq(users.kind, 'agent')))
        .limit(1)
      return row !== undefined
    },

    async remove(workspaceId, agentId, actorId, at) {
      // Its issues are unassigned like a removed member's (member-repository.ts): the activity
      // rows first, while assignee_id still names the agent. One transaction with the rest.
      const workspaceTeams = sql`(SELECT id FROM teams WHERE workspace_id = ${workspaceId})`
      await db.batch([
        db.run(sql`INSERT INTO issue_activity (id, issue_id, actor_id, field, from_value, to_value, created_at)
          SELECT lower(hex(randomblob(16))), id, ${actorId}, 'assignee', ${agentId}, NULL, ${at}
          FROM issues WHERE assignee_id = ${agentId} AND team_id IN ${workspaceTeams}`),
        db.run(sql`UPDATE issues SET assignee_id = NULL, updated_at = ${at}
          WHERE assignee_id = ${agentId} AND team_id IN ${workspaceTeams}`),
        db.delete(teamMembers).where(and(eq(teamMembers.userId, agentId), inArray(teamMembers.teamId, teamIdsOf(workspaceId)))),
        db.run(sql`DELETE FROM project_members WHERE user_id = ${agentId}
          AND project_id IN (SELECT id FROM projects WHERE workspace_id = ${workspaceId})`),
        db.delete(workspaceMembers).where(and(eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.userId, agentId))),
        // An agent belongs to exactly one workspace, so all of its tokens go, session tokens too,
        // and its open sessions end (M2 S2: the `revoke` event, so state error).
        db.update(apiTokens).set({ revokedAt: new Date(at) }).where(and(eq(apiTokens.userId, agentId), isNull(apiTokens.revokedAt))),
        db.run(sql`UPDATE agent_sessions SET state = 'error', summary = 'The agent was removed', completed_at = ${at}, updated_at = ${at}
          WHERE agent_id = ${agentId} AND workspace_id = ${workspaceId} AND state NOT IN ('complete', 'error', 'stale')`)
      ])
    }
  }
}
