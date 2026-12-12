import { and, desc, eq, sql } from 'drizzle-orm'
import type { Db } from '#layers/core/server/db/client'
// Relative imports on purpose, like the schema files: drizzle-kit loads them without Nuxt aliases.
import { projectUpdates } from '../../../workspace/server/db/schema'
import type { ProjectUpdate } from '../../shared/projects'
import type { ProjectUpdateRepository } from '../domain/ports'

type Row = typeof projectUpdates.$inferSelect

const toUpdate = ({ createdAt, editedAt, ...row }: Row): ProjectUpdate =>
  ({ ...row, createdAt: createdAt.getTime(), editedAt: editedAt?.getTime() ?? null })

export function createProjectUpdateRepository(db: Db): ProjectUpdateRepository {
  return {
    async list(projectId) {
      const rows = await db.select().from(projectUpdates)
        .where(eq(projectUpdates.projectId, projectId))
        .orderBy(desc(projectUpdates.createdAt), desc(sql`rowid`))
      return rows.map(toUpdate)
    },

    async find(projectId, id) {
      const [row] = await db.select().from(projectUpdates)
        .where(and(eq(projectUpdates.projectId, projectId), eq(projectUpdates.id, id))).limit(1)
      return row && toUpdate(row)
    },

    async create({ id, projectId, authorId, health, body, createdAt }, max) {
      // One statement, so concurrent posts can't both pass the count and go over the cap.
      const result = await db.run(sql`INSERT INTO project_updates (id, project_id, author_id, health, body, created_at)
        SELECT ${id}, ${projectId}, ${authorId}, ${health}, ${body}, ${createdAt}
        WHERE (SELECT count(*) FROM project_updates WHERE project_id = ${projectId}) < ${max}`)
      return result.rowsAffected > 0
    },

    async edit(id, authorId, { editedAt, ...patch }) {
      const [row] = await db.update(projectUpdates)
        .set({ ...patch, editedAt: new Date(editedAt) })
        .where(and(eq(projectUpdates.id, id), eq(projectUpdates.authorId, authorId)))
        .returning()
      return row && toUpdate(row)
    },

    async delete(id, authorId) {
      const rows = await db.delete(projectUpdates)
        .where(and(eq(projectUpdates.id, id), eq(projectUpdates.authorId, authorId)))
        .returning({ id: projectUpdates.id })
      return rows.length > 0
    }
  }
}
