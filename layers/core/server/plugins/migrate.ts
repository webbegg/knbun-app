// Start migrating at boot. Nitro does not await async plugins, so the Effect `Db`
// service also awaits ensureDbReady() before handing out the client (db/service.ts).
export default defineNitroPlugin(() => {
  ensureDbReady().catch((error) => {
    console.error('[knbun] database migration failed', error)
  })
})
