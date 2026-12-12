import { sql } from 'drizzle-orm'
import { nameKey } from '../../shared/names'
import type { Db } from './client'

/** Tables whose names are unique per workspace through a name_key column (migration 0009). */
const NAMED_TABLES = ['labels', 'projects'] as const

/** Names left without a key because they collide, e.g. `labels in workspace w: "Équipe", "équipe"`. */
export type NameCollision = string

/**
 * Fills name_key where it is missing. SQL can't fold Unicode case, so migration 0009 adds
 * the column empty and this runs after every migrate; it is a no-op once filled.
 *
 * Names that get the same key in one workspace (allowed before, like "Équipe" and
 * "équipe") keep no key and are returned, so the app still starts: the old lower(name)
 * index guards them meanwhile. Once one is renamed, the next start fills the rest.
 */
export async function backfillNameKeys(db: Db): Promise<NameCollision[]> {
  const collisions: NameCollision[] = []
  for (const table of NAMED_TABLES) {
    // Migrated only part way (say, a test seeding data for an older migration).
    const [hasColumn] = await db.all(sql`SELECT 1 FROM pragma_table_info(${table}) WHERE name = 'name_key'`)
    if (!hasColumn) {
      continue
    }
    // Immediate: holds the write lock from the first read, so another instance starting
    // at the same time can't fill keys between this check and these writes.
    await db.transaction(async (tx) => {
      const rows = await tx.all<{ id: string, workspaceId: string, name: string, key: string | null }>(
        sql`SELECT id, workspace_id AS workspaceId, name, name_key AS key FROM ${sql.identifier(table)}`
      )
      if (!rows.some(row => row.key === null)) {
        return
      }
      const groups = new Map<string, typeof rows>()
      for (const row of rows) {
        const group = `${row.workspaceId}\u0000${row.key ?? nameKey(row.name)}`
        groups.set(group, [...groups.get(group) ?? [], row])
      }
      for (const group of groups.values()) {
        if (group.length > 1) {
          collisions.push(`${table} in workspace ${group[0]!.workspaceId}: ${group.map(row => JSON.stringify(row.name)).join(', ')}`)
          continue
        }
        const [row] = group
        if (row!.key === null) {
          await tx.run(sql`UPDATE ${sql.identifier(table)} SET name_key = ${nameKey(row!.name)} WHERE id = ${row!.id}`)
        }
      }
    }, { behavior: 'immediate' })
  }
  return collisions
}
