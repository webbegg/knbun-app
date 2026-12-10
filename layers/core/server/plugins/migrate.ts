// Start migrating at boot. Nitro does not await async plugins, so API handlers
// also await ensureDbReady() (see defineApiHandler) before touching the database.
export default defineNitroPlugin(() => {
  ensureDbReady().catch((error) => {
    console.error('[knbun] database migration failed', error)
  })
})
