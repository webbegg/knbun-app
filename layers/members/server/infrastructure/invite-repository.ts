import { and, desc, eq, gt, isNull, sql } from 'drizzle-orm'
import type { Db } from '#layers/core/server/db/client'
// Relative imports on purpose, like the schema files: drizzle-kit loads them without Nuxt aliases.
import { users } from '../../../auth/server/db/schema'
import { workspaceMembers, workspaces } from '../../../workspace/server/db/schema'
import { workspaceInvites } from '../db/schema'
import type { InviteRepository } from '../domain/ports'

const open = and(isNull(workspaceInvites.acceptedAt), isNull(workspaceInvites.revokedAt))

export function createInviteRepository(db: Db): InviteRepository {
  return {
    async create(invite) {
      // batch() runs as one implicit transaction: all rows land or none do.
      await db.batch([
        db.update(workspaceInvites)
          .set({ revokedAt: new Date(invite.createdAt) })
          .where(and(eq(workspaceInvites.workspaceId, invite.workspaceId), eq(workspaceInvites.email, invite.email), open)),
        db.insert(workspaceInvites).values({ ...invite, createdAt: new Date(invite.createdAt), expiresAt: new Date(invite.expiresAt) })
      ])
    },

    async listPending(workspaceId, now) {
      const rows = await db
        .select({
          id: workspaceInvites.id,
          email: workspaceInvites.email,
          role: workspaceInvites.role,
          invitedBy: users.name,
          createdAt: workspaceInvites.createdAt,
          expiresAt: workspaceInvites.expiresAt
        })
        .from(workspaceInvites)
        .innerJoin(users, eq(users.id, workspaceInvites.invitedBy))
        .where(and(eq(workspaceInvites.workspaceId, workspaceId), open, gt(workspaceInvites.expiresAt, new Date(now))))
        .orderBy(desc(workspaceInvites.createdAt))
      return rows.map(row => ({ ...row, createdAt: row.createdAt.getTime(), expiresAt: row.expiresAt.getTime() }))
    },

    async findByTokenHash(tokenHash) {
      const [row] = await db
        .select({
          id: workspaceInvites.id,
          workspace: { id: workspaces.id, name: workspaces.name, slug: workspaces.slug },
          email: workspaceInvites.email,
          role: workspaceInvites.role,
          invitedBy: users.name,
          expiresAt: workspaceInvites.expiresAt,
          acceptedAt: workspaceInvites.acceptedAt,
          revokedAt: workspaceInvites.revokedAt
        })
        .from(workspaceInvites)
        .innerJoin(workspaces, eq(workspaces.id, workspaceInvites.workspaceId))
        .innerJoin(users, eq(users.id, workspaceInvites.invitedBy))
        .where(eq(workspaceInvites.tokenHash, tokenHash))
        .limit(1)
      if (!row) {
        return undefined
      }
      return {
        ...row,
        expiresAt: row.expiresAt.getTime(),
        acceptedAt: row.acceptedAt?.getTime() ?? null,
        revokedAt: row.revokedAt?.getTime() ?? null
      }
    },

    async revoke(workspaceId, inviteId, at) {
      const result = await db.update(workspaceInvites)
        .set({ revokedAt: new Date(at) })
        .where(and(eq(workspaceInvites.id, inviteId), eq(workspaceInvites.workspaceId, workspaceId), open))
      return result.rowsAffected > 0
    },

    async accept(inviteId, userId, at) {
      // The inserts only match the invite if the UPDATE above them claimed it for this user at
      // this instant, so a lost race (or a stale invite) adds nobody. All three run as one transaction.
      const claimedBy = sql`id = ${inviteId} AND accepted_by = ${userId} AND accepted_at = ${at}`
      const [claim] = await db.batch([
        db.update(workspaceInvites)
          .set({ acceptedAt: new Date(at), acceptedBy: userId })
          .where(and(eq(workspaceInvites.id, inviteId), open, gt(workspaceInvites.expiresAt, new Date(at)))),
        db.run(sql`INSERT INTO workspace_members (workspace_id, user_id, role)
          SELECT workspace_id, ${userId}, role FROM workspace_invites WHERE ${claimedBy}
          ON CONFLICT DO NOTHING`),
        db.run(sql`INSERT INTO team_members (team_id, user_id)
          SELECT teams.id, ${userId} FROM teams
          WHERE teams.workspace_id = (SELECT workspace_id FROM workspace_invites WHERE ${claimedBy})
            AND teams.archived_at IS NULL
          ON CONFLICT DO NOTHING`)
      ])
      return claim.rowsAffected > 0
    },

    async isMemberByEmail(workspaceId, email) {
      const [row] = await db
        .select({ id: users.id })
        .from(users)
        .innerJoin(workspaceMembers, eq(workspaceMembers.userId, users.id))
        .where(and(eq(workspaceMembers.workspaceId, workspaceId), eq(users.email, email)))
        .limit(1)
      return row !== undefined
    },

    async findUser(userId) {
      const [row] = await db.select({ email: users.email, kind: users.kind, emailVerifiedAt: users.emailVerifiedAt }).from(users).where(eq(users.id, userId)).limit(1)
      return row && { email: row.email, kind: row.kind, emailVerified: row.emailVerifiedAt !== null }
    }
  }
}
