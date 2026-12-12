import { makeApp } from '#layers/core/server/app'

// Builds the Effect app from the live Nitro values. Old routes and Effect code share them
// during the migration: one database client and migration run, one event bus, one set of
// rate limiters, one session cookie.
export default defineNitroPlugin((nitro) => {
  // First: a missing or short NUXT_SESSION_PASSWORD throws here and stops the server.
  const session = useSessionSettings()
  const app = makeApp({
    db: { open: useDb, ready: ensureDbReady },
    mailer: useMailer(),
    bus: useEventBus(),
    rateLimiter: useRateLimiter,
    trustProxy: Boolean(useRuntimeConfig().trustProxy),
    appUrl: useAppUrl,
    session
  })
  setEffectApp(app)
  // The trash purge runs now (at boot, not on the first request), then hourly.
  app.startJobs()
  nitro.hooks.hook('close', () => app.dispose())
})
