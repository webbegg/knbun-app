import { fileURLToPath } from 'node:url'

// Core layer: persistence, error contract and client data cache. No UI, no domain rules.
export default defineNuxtConfig({
  modules: ['@pinia/nuxt', '@pinia/colada-nuxt'],

  runtimeConfig: {
    db: {
      // Override with NUXT_DB_URL / NUXT_DB_AUTH_TOKEN (e.g. a Turso URL).
      url: 'file:.data/knbun.db',
      authToken: '',
      migrationsDir: fileURLToPath(new URL('./server/db/migrations', import.meta.url))
    },
    // Where links in emails point, e.g. https://knbun.example.com (NUXT_APP_URL). Required in production.
    appUrl: '',
    mail: {
      // NUXT_MAIL_RESEND_API_KEY and NUXT_MAIL_FROM (a sender on a domain verified with Resend).
      resendApiKey: '',
      from: 'knbun <onboarding@resend.dev>'
    }
  }
})
