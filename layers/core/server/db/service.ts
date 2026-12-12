import { Context, Effect, Layer } from 'effect'
import type { Db as Database } from './client'

/**
 * The database, for Effect repositories. `client` waits until migrations have run; a
 * failed migration is not remembered, so the next request tries again. Until the old
 * Nitro routes are gone (T11), the live layer wraps `useDb()` / `ensureDbReady()`, so old
 * and new code share one client and one migration run.
 */
export class Db extends Context.Service<Db, {
  readonly client: Effect.Effect<Database>
}>()('knbun/core/Db') {
  /** Over a client and a readiness check, e.g. `useDb` and `ensureDbReady`. */
  static layerFrom(open: () => Database, ready: () => Promise<void>) {
    return Layer.succeed(Db, Db.of({
      client: Effect.promise(ready).pipe(Effect.map(open))
    }))
  }

  /** Over an already-migrated database, e.g. `createTestDb()`. */
  static layerReady(database: Database) {
    return Layer.succeed(Db, Db.of({ client: Effect.succeed(database) }))
  }
}
