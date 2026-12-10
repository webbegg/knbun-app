import { defineConfig } from 'drizzle-kit'

// Each domain layer owns its tables; migrations are generated into the core layer,
// which applies them at server start (layers/core/server/plugins/migrate.ts).
export default defineConfig({
  dialect: 'turso',
  schema: './layers/*/server/db/schema.ts',
  out: './layers/core/server/db/migrations',
  dbCredentials: {
    url: process.env.NUXT_DB_URL ?? 'file:.data/knbun.db'
  }
})
