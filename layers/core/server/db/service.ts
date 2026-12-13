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
   * first (libsql does not). On shutdown, a migration in flight may finish (up to
   * `shutdownWaitMs`) before the client is closed, and nothing opens a client after.
   */
  static layer(config: DbConfig, options: {
    /** Test seams: how migrations run and how the folder of a `file:` database is made. */
    migrate?: (database: Database, folder: string) => Promise<void>
    makeFolder?: (path: string) => Promise<unknown>
    shutdownWaitMs?: number
  } = {}) {
    const migrate = options.migrate ?? migrateDb
    const makeFolder = options.makeFolder ?? ((path: string) => mkdir(path, { recursive: true }))
    return Layer.effect(Db, Effect.gen(function* () {
      let database: ReturnType<typeof createDb> | undefined
      let ready: Promise<Database> | undefined
      let closed = false
      yield* Effect.addFinalizer(() => Effect.promise(async () => {
        closed = true
        if (ready !== undefined) {
          let timer: ReturnType<typeof setTimeout> | undefined
          await Promise.race([
            ready.catch(() => {}),
            new Promise((resolve) => {
              timer = setTimeout(resolve, options.shutdownWaitMs ?? 5000)
            })
          ])
          clearTimeout(timer)
        }
        try {
          database?.$client.close()
        } catch (error) {
          console.error('[knbun] closing the database failed', error)
        }
      }))
      const open = () => ready ??= (async () => {
        if (config.url.startsWith('file:')) {
          await makeFolder(dirname(config.url.slice('file:'.length)))
        }
        if (closed) {
          throw new Error('[knbun] the database is closed: the server is shutting down')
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
