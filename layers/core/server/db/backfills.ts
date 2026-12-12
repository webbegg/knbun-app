import { sql } from 'drizzle-orm'
import { nameKey } from '../../shared/names'
import type { Db } from './client'

/** Tables whose names are unique per workspace through a name_key column (migration 0009). */
const NAMED_TABLES = ['labels', 'projects'] as const

/**
 * Fills name_key where it is missing. SQL can't fold Unicode case, so migration 0009 adds
 * the column empty and this runs after every migrate; it is a no-op once filled.
 *
 * Rows that end up with the same key in one workspace (allowed before, like "Équipe" and
 * "équipe") are reported by name and nothing is written, so whoever runs the app can
 * rename one and restart.
 */
export async function backfillNameKeys(db: Db): Promise<void> {
  for (const table of NAMED_TABLES) {
    // Migrated only part way (say, a test seeding data for an older migration).
    const [hasColumn] = await db.all(sql`SELECT 1 FROM pragma_table_info(${table}) WHERE name = 'name_key'`)
    if (!hasColumn) {
      continue
    }
    const missing = await db.all<{ id: string, workspaceId: string, name: string }>(
      sql`SELECT id, workspace_id AS workspaceId, name FROM ${sql.identifier(table)} WHERE name_key IS NULL`
    )
    if (missing.length === 0) {
      continue
    }
    const filled = await db.all<{ workspaceId: string, name: string, key: string }>(
      sql`SELECT workspace_id AS workspaceId, name, name_key AS key FROM ${sql.identifier(table)} WHERE name_key IS NOT NULL`
    )
    const byKey = new Map<string, string[]>()
    for (const row of [...filled, ...missing.map(row => ({ ...row, key: nameKey(row.name) }))]) {
      const group = `${row.workspaceId}\u0000${row.key}`
      byKey.set(group, [...byKey.get(group) ?? [], row.name])
    }
    const collisions = [...byKey].filter(([, names]) => names.length > 1)
    if (collisions.length > 0) {
      const lines = collisions.map(([group, names]) =>
        `${table} in workspace ${group.split('\u0000')[0]}: ${names.map(name => JSON.stringify(name)).join(', ')}`)
      throw new Error(`These names count as the same now that case is ignored in every language. Rename all but one in each group, then restart:\n${lines.join('\n')}`)
    }
    await db.transaction(async (tx) => {
      for (const row of missing) {
        await tx.run(sql`UPDATE ${sql.identifier(table)} SET name_key = ${nameKey(row.name)} WHERE id = ${row.id}`)
      }
    })
  }
}
