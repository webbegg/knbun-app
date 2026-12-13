import { createClient } from '@libsql/client'
import type { Client } from '@libsql/client'
import { drizzle } from 'drizzle-orm/libsql'
import type { LibSQLDatabase } from 'drizzle-orm/libsql'
import { migrate } from 'drizzle-orm/libsql/migrator'
import { backfillNameKeys } from './backfills'

/**
 * The database handle every repository receives. Domain layers own their
 * tables (layers/<domain>/server/db/schema.ts); core only owns the connection.
 */
export type Db = LibSQLDatabase

/** A database over a new libsql client; `$client.close()` releases it. */
export function createDb(url: string, authToken?: string): Db & { $client: Client } {
  return drizzle(createClient({ url, authToken }))
}

export async function migrateDb(db: Db, migrationsFolder: string): Promise<void> {
  await migrate(db, { migrationsFolder })
  // Data SQL can't compute; each step is a no-op once done.
  const collisions = await backfillNameKeys(db)
  if (collisions.length > 0) {
    console.warn(`[knbun] These names count as the same now that case is ignored in every language. Rename all but one in each group; the next start finishes the upgrade:\n${collisions.join('\n')}`)
  }
}
