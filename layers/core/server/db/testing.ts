import { fileURLToPath } from 'node:url'
import { createDb, migrateDb } from './client'
import type { Db } from './client'

const migrationsFolder = fileURLToPath(new URL('./migrations', import.meta.url))

/** A fresh, fully migrated in-memory database for repository and use-case tests. */
export async function createTestDb(): Promise<Db> {
  const db = createDb(':memory:')
  await migrateDb(db, migrationsFolder)
  return db
}
