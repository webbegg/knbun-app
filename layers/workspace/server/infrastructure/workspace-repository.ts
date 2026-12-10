import { and, asc, eq, inArray } from 'drizzle-orm'
import type { Db } from '#layers/core/server/db/client'
import { teamMembers, teams, workflowStates, workspaceMembers, workspaces } from '../db/schema'
import type { WorkspaceRepository } from '../domain/ports'
import type { TeamWithStates } from '../../shared/types'

const isUniqueViolation = (error: unknown) =>
  error instanceof Error && /UNIQUE constraint failed/i.test(`${error.message} ${(error.cause as Error | undefined)?.message ?? ''}`)

export function createWorkspaceRepository(db: Db): WorkspaceRepository {
  return {
    async createWithDefaults({ workspace, ownerId, team, states }) {
      try {
        // batch() runs as one implicit transaction: all rows land or none do.
        await db.batch([
          db.insert(workspaces).values(workspace),
          db.insert(workspaceMembers).values({ workspaceId: workspace.id, userId: ownerId, role: 'owner' }),
          db.insert(teams).values({ ...team, workspaceId: workspace.id }),
          db.insert(teamMembers).values({ teamId: team.id, userId: ownerId }),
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

    async listForUser(userId) {
      return db
        .select({ id: workspaces.id, name: workspaces.name, slug: workspaces.slug })
        .from(workspaces)
        .innerJoin(workspaceMembers, eq(workspaceMembers.workspaceId, workspaces.id))
        .where(eq(workspaceMembers.userId, userId))
        .orderBy(asc(workspaces.name))
    },

    async findMembership(slug, userId) {
      const [row] = await db
        .select({ id: workspaces.id, name: workspaces.name, slug: workspaces.slug, role: workspaceMembers.role })
        .from(workspaces)
        .innerJoin(workspaceMembers, eq(workspaceMembers.workspaceId, workspaces.id))
        .where(and(eq(workspaces.slug, slug), eq(workspaceMembers.userId, userId)))
        .limit(1)
      if (!row) {
        return undefined
      }
      const { role, ...workspace } = row
      return { workspace, role }
    },

    async listTeamsWithStates(workspaceId, userId) {
      const teamRows = await db
        .select({ id: teams.id, name: teams.name, key: teams.key })
        .from(teams)
        .innerJoin(teamMembers, eq(teamMembers.teamId, teams.id))
        .where(and(eq(teams.workspaceId, workspaceId), eq(teamMembers.userId, userId)))
        .orderBy(asc(teams.name))
      if (teamRows.length === 0) {
        return []
      }
      const stateRows = await db
        .select()
        .from(workflowStates)
        .where(inArray(workflowStates.teamId, teamRows.map(t => t.id)))
        .orderBy(asc(workflowStates.position))

      return teamRows.map((team): TeamWithStates => ({
        ...team,
        states: stateRows
          .filter(s => s.teamId === team.id)
          .map(({ id, name, type, color, position }) => ({ id, name, type, color, position }))
      }))
    }
  }
}
