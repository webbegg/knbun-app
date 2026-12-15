import { Effect } from 'effect'
import { makeApp } from '#layers/core/server/app'
import { DatabaseUnavailable, Db } from '#layers/core/server/db/service'
import { liveAgentRuntime } from '#layers/agents/server/agent/live-runtime'

// Builds the Effect app from the live Nitro values: the database and its migrations, the
// event bus, the rate limiters and the session cookie all live in it.
export default defineNitroPlugin((nitro) => {
  // First: a missing or short NUXT_SESSION_PASSWORD throws here and stops the server.
  const session = useSessionSettings()
  const { url, authToken, migrationsDir } = useRuntimeConfig().db
  const agent = useRuntimeConfig().agent
  const app = makeApp({
    db: Db.layer({ url, authToken, migrationsDir }),
    mailer: useMailer(),
    rateLimiter: useRateLimiter,
    trustProxy: Boolean(useRuntimeConfig().trustProxy),
    appUrl: useAppUrl,
    session,
    agent: {
      secret: String(agent.secret ?? ''),
      mcpUrl: String(agent.mcpUrl ?? ''),
      reposDir: String(agent.reposDir ?? ''),
      databaseUrl: url,
      runtime: liveAgentRuntime({ claudePath: String(agent.claudePath ?? '') })
    }
  })
  setEffectApp(app)
  // Migrate at boot, not on the first request, waiting however long it takes. A failure is
  // logged; requests get 503 during the cool-down, then the next one retries.
  app.runtime.runPromise(Effect.gen(function* () {
    const db = yield* Db
    yield* db.ready
  })).catch((error: unknown) => {
    console.error('[knbun] database migration failed', error instanceof DatabaseUnavailable ? error.cause : error)
  })
  // The trash purge runs now (at boot, not on the first request), then hourly.
  app.startJobs()
  // `pnpm dev` only: a verified account to sign in with. Imported inside the guard, so
  // production builds drop the module and its known password entirely.
  if (import.meta.dev) {
    import('#layers/workspace/server/jobs/dev-account').then(({ ensureDevAccount }) => app.runtime.runFork(ensureDevAccount))
  }
  nitro.hooks.hook('close', () => app.dispose())
})
