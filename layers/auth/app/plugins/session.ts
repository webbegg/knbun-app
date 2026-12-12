// Loads the session before the router's first navigation, so `auth.global.ts` reads
// `loggedIn` synchronously on a reload (the SPA has no server-rendered session).
export default defineNuxtPlugin({
  name: 'knbun-session',
  parallel: false,
  async setup() {
    await useUserSession().fetch()
  }
})
