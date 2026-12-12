import { createClient } from '@libsql/client'
import { drizzle } from 'drizzle-orm/libsql'
import type { LibSQLDatabase } from 'drizzle-orm/libsql'
import { migrate } from 'drizzle-orm/libsql/migrator'
import { backfillNameKeys } from './backfills'

/**
 * The database handle every repository receives. Domain layers own their
 * tables (layers/<domain>/server/db/schema.ts); core only owns the connection.
 */
export type Db = LibSQLDatabase

export function createDb(url: string, authToken?: string): Db {
  return drizzle(createClient({ url, authToken }))
}

export async function migrateDb(db: Db, migrationsFolder: string): Promise<void> {
  await migrate(db, { migrationsFolder })
  // Data SQL can't compute; each step is a no-op once done.
  await backfillNameKeys(db)
}
