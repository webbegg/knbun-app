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
 * The database could not be opened or migrated, or is still migrating past a request's
 * wait. A defect (repositories don't model it); the API edge answers 503 with Retry-After
 * and logs `cause`, which never reaches the response.
 */
export class DatabaseUnavailable extends Error {
  constructor(readonly retryAfterSeconds: number, override readonly cause?: unknown) {
    super('[knbun] the database is unavailable', { cause })
    this.name = 'DatabaseUnavailable'
  }
}

const RETRY_AFTER_MS = 1000
const MAX_RETRY_AFTER_MS = 30_000
const WAIT_MS = 15_000

/**
 * The database, for Effect repositories. `client` waits until migrations have run; after a
 * failure it answers unavailable for a cool-down, then the next request tries again.
 */
export class Db extends Context.Service<Db, {
  readonly client: Effect.Effect<Database>
  /** For boot: waits for the attempt however long it takes, cool-down or not. */
  readonly ready: Effect.Effect<Database>
}>()('knbun/core/Db') {
  /**
   * The app's database. The first use opens the client and runs the migrations; requests
   * arriving meanwhile wait for the same run, each at most `waitMs` (then unavailable, while
   * the run goes on: never two at once). A failure fails its requests as `DatabaseUnavailable`
   * and starts a cool-down (`retryAfterMs`, doubled after each failure in a row up to 30 s)
   * during which requests fail at once; the first request after it tries again. Building the
   * layer itself never fails, so the runtime never keeps a failed build. The parent folder of a `file:` database is created
   * first (libsql does not). On shutdown, a migration in flight may finish (up to
   * `shutdownWaitMs`) before the client is closed, and nothing opens a client after.
   */
  static layer(config: DbConfig, options: {
    /** Test seams: how migrations run and how the folder of a `file:` database is made. */
    migrate?: (database: Database, folder: string) => Promise<void>
    makeFolder?: (path: string) => Promise<unknown>
    shutdownWaitMs?: number
    /** Cool-down after the first failure in a row (default 1 s). */
    retryAfterMs?: number
    /** How long one request waits for a migration in flight (default 15 s). */
    waitMs?: number
    now?: () => number
  } = {}) {
    const now = options.now ?? Date.now
    const retryAfterMs = options.retryAfterMs ?? RETRY_AFTER_MS
    const migrate = options.migrate ?? migrateDb
    const makeFolder = options.makeFolder ?? ((path: string) => mkdir(path, { recursive: true }))
    return Layer.effect(Db, Effect.gen(function* () {
      let database: ReturnType<typeof createDb> | undefined
      let ready: Promise<Database> | undefined
      let closed = false
      // Failures in a row; it never resets, because after a success nothing tries again.
      let failures = 0
      let retryAt = 0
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
      const attempt = () => ready ??= (async () => {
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
        failures++
        retryAt = now() + Math.min(retryAfterMs * 2 ** Math.min(failures - 1, 16), MAX_RETRY_AFTER_MS)
        throw new DatabaseUnavailable(Math.max(0, retryAt - now()) / 1000, error)
      })
      const coolingDown = Effect.suspend(() => ready === undefined && now() < retryAt
        ? Effect.die(new DatabaseUnavailable((retryAt - now()) / 1000))
        : Effect.void)
      const waitMs = options.waitMs ?? WAIT_MS
      const client = coolingDown.pipe(
        Effect.andThen(Effect.promise(attempt)),
        Effect.timeoutOrElse({
          duration: waitMs,
          orElse: () => Effect.die(new DatabaseUnavailable(1))
        })
      )
      return Db.of({ client, ready: Effect.promise(attempt) })
    }))
  }

  /** Over an already-migrated database, e.g. `createTestDb()`. */
  static layerReady(database: Database) {
    return Layer.succeed(Db, Db.of({ client: Effect.succeed(database), ready: Effect.succeed(database) }))
  }
}
