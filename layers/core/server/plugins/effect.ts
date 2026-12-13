import { Effect } from 'effect'
import { makeApp } from '#layers/core/server/app'
import { Db } from '#layers/core/server/db/service'

// Builds the Effect app from the live Nitro values: the database and its migrations, the
// event bus, the rate limiters and the session cookie all live in it.
export default defineNitroPlugin((nitro) => {
  // First: a missing or short NUXT_SESSION_PASSWORD throws here and stops the server.
  const session = useSessionSettings()
  const { url, authToken, migrationsDir } = useRuntimeConfig().db
  const app = makeApp({
    db: Db.layer({ url, authToken, migrationsDir }),
    mailer: useMailer(),
    rateLimiter: useRateLimiter,
    trustProxy: Boolean(useRuntimeConfig().trustProxy),
    appUrl: useAppUrl,
    session
  })
  setEffectApp(app)
  // Migrate at boot, not on the first request. A failure is logged; the next use retries.
  app.runtime.runPromise(Effect.gen(function* () {
    const db = yield* Db
    yield* db.client
  })).catch((error: unknown) => {
    console.error('[knbun] database migration failed', error)
  })
  // The trash purge runs now (at boot, not on the first request), then hourly.
  app.startJobs()
  nitro.hooks.hook('close', () => app.dispose())
})
