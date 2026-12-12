import { and, eq, sql } from 'drizzle-orm'
import type { Db } from '#layers/core/server/db/client'
import { nameKey } from '#layers/core/shared/names'
// Relative imports on purpose, like the schema files: drizzle-kit loads them without Nuxt aliases.
import { labels } from '../../../workspace/server/db/schema'
import type { LabelRepository } from '../domain/ports'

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

export function createLabelRepository(db: Db): LabelRepository {
  const select = () => db
    .select({
      id: labels.id,
      name: labels.name,
      color: labels.color,
      // Spelled out: Drizzle renders columns unqualified, and inside the subquery "id" would be the issue's.
      issueCount: sql<number>`(SELECT count(*) FROM issue_labels il JOIN issues i ON i.id = il.issue_id
        WHERE il.label_id = labels.id AND i.deleted_at IS NULL)`
    })
    .from(labels)

  return {
    list(workspaceId) {
      return select().where(eq(labels.workspaceId, workspaceId)).orderBy(sql`lower(${labels.name})`)
    },

    async find(workspaceId, id) {
      const [row] = await select().where(and(eq(labels.workspaceId, workspaceId), eq(labels.id, id))).limit(1)
      return row
    },

    async create(workspaceId, { id, name, color }, max) {
      // One statement, so concurrent creates can't both pass the count and go over the cap.
      let inserted = 0
      const ok = await unlessTaken(async () => {
        const result = await db.run(sql`INSERT INTO labels (id, workspace_id, name, name_key, color)
          SELECT ${id}, ${workspaceId}, ${name}, ${nameKey(name)}, ${color}
          WHERE (SELECT count(*) FROM labels WHERE workspace_id = ${workspaceId}) < ${max}`)
        inserted = result.rowsAffected
      })
      return !ok ? 'taken' : inserted > 0 ? 'created' : 'full'
    },

    update(id, patch) {
      const key = patch.name === undefined ? {} : { nameKey: nameKey(patch.name) }
      return unlessTaken(() => db.update(labels).set({ ...patch, ...key }).where(eq(labels.id, id)))
    },

    async delete(id) {
      // issue_labels rows go with it (ON DELETE CASCADE).
      await db.delete(labels).where(eq(labels.id, id))
    }
  }
}
