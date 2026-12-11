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
    // Set NUXT_TRUST_PROXY=true only behind a reverse proxy that appends the client's address
    // to X-Forwarded-For; otherwise rate limits would see the proxy, or trust spoofed headers.
    trustProxy: false,
    mail: {
      // NUXT_MAIL_RESEND_API_KEY and NUXT_MAIL_FROM (a sender on a domain verified with Resend).
      resendApiKey: '',
      from: 'knbun <onboarding@resend.dev>'
    }
  }
})
