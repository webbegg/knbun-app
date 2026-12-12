import { and, eq, sql } from 'drizzle-orm'
import type { Db } from '#layers/core/server/db/client'
// Relative imports on purpose, like the schema files: drizzle-kit loads them without Nuxt aliases.
import { projectMilestones } from '../../../workspace/server/db/schema'
import type { ProjectMilestoneRepository } from '../domain/ports'
import { unlessTaken } from './unique'

const columns = { id: projectMilestones.id, projectId: projectMilestones.projectId, name: projectMilestones.name, targetDate: projectMilestones.targetDate }

export function createProjectMilestoneRepository(db: Db): ProjectMilestoneRepository {
  return {
    async find(projectId, id) {
      const [row] = await db.select(columns).from(projectMilestones)
        .where(and(eq(projectMilestones.projectId, projectId), eq(projectMilestones.id, id))).limit(1)
      return row
    },

    async create({ id, projectId, name, targetDate }, max) {
      // One statement, so concurrent adds can't both pass the count and go over the cap.
      let inserted = 0
      const ok = await unlessTaken(async () => {
        const result = await db.run(sql`INSERT INTO project_milestones (id, project_id, name, target_date, created_at)
          SELECT ${id}, ${projectId}, ${name}, ${targetDate}, ${Date.now()}
          WHERE (SELECT count(*) FROM project_milestones WHERE project_id = ${projectId}) < ${max}`)
        inserted = result.rowsAffected
      })
      return !ok ? 'taken' : inserted > 0 ? 'created' : 'full'
    },

    update(id, patch) {
      return unlessTaken(() => db.update(projectMilestones).set(patch).where(eq(projectMilestones.id, id)))
    },

    async delete(id) {
      // Its issues stay in the project, with no milestone (ON DELETE SET NULL).
      await db.delete(projectMilestones).where(eq(projectMilestones.id, id))
    }
  }
}
