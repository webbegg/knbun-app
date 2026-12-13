import { and, asc, eq, inArray, sql } from 'drizzle-orm'
import type { Db } from '#layers/core/server/db/client'
// Relative import on purpose, like the schema files: drizzle-kit loads them without Nuxt aliases.
import { users } from '../../../auth/server/db/schema'
import { labels, projectMilestones, projects, teamMembers, teams, workflowStates, workspaceMembers, workspaces } from '../db/schema'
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
        .select({ id: teams.id, name: teams.name, key: teams.key, archivedAt: teams.archivedAt })
        .from(teams)
        .innerJoin(teamMembers, eq(teamMembers.teamId, teams.id))
        .where(and(eq(teams.workspaceId, workspaceId), eq(teamMembers.userId, userId)))
        .orderBy(asc(teams.name))
      if (teamRows.length === 0) {
        return []
      }
      const teamIds = teamRows.map(t => t.id)
      const [stateRows, memberRows] = await Promise.all([
        db.select().from(workflowStates).where(inArray(workflowStates.teamId, teamIds)).orderBy(asc(workflowStates.position)),
        db.select().from(teamMembers).where(inArray(teamMembers.teamId, teamIds))
      ])

      return teamRows.map(({ archivedAt, ...team }): TeamWithStates => ({
        ...team,
        archived: archivedAt !== null,
        states: stateRows
          .filter(s => s.teamId === team.id)
          .map(({ id, name, type, color, position }) => ({ id, name, type, color, position })),
        memberIds: memberRows.filter(m => m.teamId === team.id).map(m => m.userId)
      }))
    },

    async listMembers(workspaceId) {
      return db
        .select({ id: users.id, name: users.name, kind: users.kind })
        .from(users)
        .innerJoin(workspaceMembers, eq(workspaceMembers.userId, users.id))
        .where(eq(workspaceMembers.workspaceId, workspaceId))
        .orderBy(asc(users.name))
    },

    async listLabels(workspaceId) {
      return db
        .select({ id: labels.id, name: labels.name, color: labels.color })
        .from(labels)
        .where(eq(labels.workspaceId, workspaceId))
        .orderBy(sql`lower(${labels.name})`)
    },

    async listProjects(workspaceId) {
      return db
        .select({ id: projects.id, name: projects.name, status: projects.status, leadId: projects.leadId, targetDate: projects.targetDate, repoUrl: projects.repoUrl })
        .from(projects)
        .where(eq(projects.workspaceId, workspaceId))
        .orderBy(sql`lower(${projects.name})`)
    },

    async listMilestones(workspaceId) {
      return db
        .select({ id: projectMilestones.id, projectId: projectMilestones.projectId, name: projectMilestones.name, targetDate: projectMilestones.targetDate })
        .from(projectMilestones)
        .innerJoin(projects, eq(projects.id, projectMilestones.projectId))
        .where(eq(projects.workspaceId, workspaceId))
        .orderBy(projectMilestones.projectId, sql`${projectMilestones.targetDate} IS NULL`, projectMilestones.targetDate, projectMilestones.createdAt, sql`project_milestones.rowid`)
    }
  }
}
