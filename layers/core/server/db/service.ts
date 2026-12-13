import { mkdir } from 'node:fs/promises'
import { dirname } from 'node:path'
import { Context, Effect, Layer } from 'effect'
import { createDb, migrateDb } from './client'
import type { Db as Database } from './client'

/** Where the database is and its migrations (runtimeConfig.db). */
export interface DbConfig {
  url: string
  authToken?: string
  migrationsDir: string
}

/**
 * The database, for Effect repositories. `client` waits until migrations have run; a
 * failed migration is not remembered, so the next request tries again.
 */
export class Db extends Context.Service<Db, {
  readonly client: Effect.Effect<Database>
}>()('knbun/core/Db') {
  /**
   * The app's database. The first use opens the client and runs the migrations; requests
   * arriving meanwhile wait for the same run. A failure is not cached (the next use retries)
   * and fails that use as a defect, a 500; building the layer itself never fails, so the
   * runtime never keeps a failed build. The parent folder of a `file:` database is created
   * first (libsql does not). The client is closed with the layer.
   */
  static layer(config: DbConfig, options: { migrate?: (database: Database, folder: string) => Promise<void> } = {}) {
    const migrate = options.migrate ?? migrateDb
    return Layer.effect(Db, Effect.gen(function* () {
      let database: ReturnType<typeof createDb> | undefined
      let ready: Promise<Database> | undefined
      yield* Effect.addFinalizer(() => Effect.sync(() => database?.$client.close()))
      const open = () => ready ??= (async () => {
        if (config.url.startsWith('file:')) {
          await mkdir(dirname(config.url.slice('file:'.length)), { recursive: true })
        }
        database ??= createDb(config.url, config.authToken || undefined)
        await migrate(database, config.migrationsDir)
        return database
      })().catch((error: unknown) => {
        ready = undefined
        throw error
      })
      return Db.of({ client: Effect.promise(open) })
    }))
  }

  /** Over an already-migrated database, e.g. `createTestDb()`. */
  static layerReady(database: Database) {
    return Layer.succeed(Db, Db.of({ client: Effect.succeed(database) }))
  }
}
