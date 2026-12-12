import { and, asc, eq, sql } from 'drizzle-orm'
import type { Db } from '#layers/core/server/db/client'
// Relative imports on purpose, like the schema files: drizzle-kit loads them without Nuxt aliases.
import { users } from '../../../auth/server/db/schema'
import { workspaceMembers } from '../../../workspace/server/db/schema'
import type { MemberRepository } from '../domain/ports'

/** True while someone other than `userId` would still own the workspace. */
const anotherOwner = (workspaceId: string, userId: string) => sql`EXISTS (
  SELECT 1 FROM workspace_members
  WHERE workspace_id = ${workspaceId} AND role = 'owner' AND user_id <> ${userId})`

export function createMemberRepository(db: Db): MemberRepository {
  const select = () => db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      kind: users.kind,
      role: workspaceMembers.role,
      joinedAt: workspaceMembers.createdAt
    })
    .from(workspaceMembers)
    .innerJoin(users, eq(users.id, workspaceMembers.userId))

  const toMember = <T extends { joinedAt: Date }>(row: T) => ({ ...row, joinedAt: row.joinedAt.getTime() })

  return {
    async list(workspaceId) {
      const rows = await select().where(eq(workspaceMembers.workspaceId, workspaceId)).orderBy(asc(users.name), asc(users.id))
      return rows.map(toMember)
    },

    async find(workspaceId, userId) {
      const [row] = await select().where(and(eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.userId, userId))).limit(1)
      return row && toMember(row)
    },

    async setRole(workspaceId, userId, role) {
      // One statement, so two owners demoting each other can't both get through.
      const result = await db.update(workspaceMembers)
        .set({ role })
        .where(and(
          eq(workspaceMembers.workspaceId, workspaceId),
          eq(workspaceMembers.userId, userId),
          sql`(${workspaceMembers.role} <> 'owner' OR ${role} = 'owner' OR ${anotherOwner(workspaceId, userId)})`
        ))
      return result.rowsAffected > 0
    },

    async remove(workspaceId, userId, actorId, at) {
      // Everything after the DELETE only applies once they are really out of the workspace,
      // so a refused removal (last owner) changes nothing. All of it is one transaction.
      // `gone` means "not a member", not "removed by this call": the loser of two racing
      // removals finds their issues already unassigned, so it has nothing left to do.
      const gone = sql`NOT EXISTS (SELECT 1 FROM workspace_members WHERE workspace_id = ${workspaceId} AND user_id = ${userId})`
      const workspaceTeams = sql`(SELECT id FROM teams WHERE workspace_id = ${workspaceId})`
      const [removed] = await db.batch([
        db.run(sql`DELETE FROM workspace_members
          WHERE workspace_id = ${workspaceId} AND user_id = ${userId}
          AND (role <> 'owner' OR ${anotherOwner(workspaceId, userId)})`),
        db.run(sql`DELETE FROM team_members WHERE user_id = ${userId} AND team_id IN ${workspaceTeams} AND ${gone}`),
        db.run(sql`DELETE FROM project_members WHERE user_id = ${userId}
          AND project_id IN (SELECT id FROM projects WHERE workspace_id = ${workspaceId}) AND ${gone}`),
        db.run(sql`INSERT INTO issue_activity (id, issue_id, actor_id, field, from_value, to_value, created_at)
          SELECT lower(hex(randomblob(16))), id, ${actorId}, 'assignee', ${userId}, NULL, ${at}
          FROM issues WHERE assignee_id = ${userId} AND team_id IN ${workspaceTeams} AND ${gone}`),
        db.run(sql`UPDATE issues SET assignee_id = NULL, updated_at = ${at}
          WHERE assignee_id = ${userId} AND team_id IN ${workspaceTeams} AND ${gone}`)
      ])
      return removed.rowsAffected > 0
    }
  }
}
