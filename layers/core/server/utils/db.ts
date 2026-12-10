import { mkdir } from 'node:fs/promises'
import { dirname } from 'node:path'
import { createDb, migrateDb } from '#layers/core/server/db/client'
import type { Db } from '#layers/core/server/db/client'

let db: Db | undefined
let ready: Promise<void> | undefined

/** Process-wide database handle, configured from runtimeConfig.db. */
export function useDb(): Db {
  if (!db) {
    const { url, authToken } = useRuntimeConfig().db
    db = createDb(url, authToken || undefined)
  }
  return db
}

/**
 * Resolves once pending migrations are applied. Memoized: the first caller runs
 * them, everyone else waits on the same promise. A failure is not cached, so the
 * next request retries.
 */
export function ensureDbReady(): Promise<void> {
  ready ??= (async () => {
    const { url, migrationsDir } = useRuntimeConfig().db
    if (url.startsWith('file:')) {
      // libsql does not create the parent folder of a local database file.
      await mkdir(dirname(url.slice('file:'.length)), { recursive: true })
    }
    await migrateDb(useDb(), migrationsDir)
  })().catch((error) => {
    ready = undefined
    throw error
  })
  return ready
}
