// Auth layer: email/password accounts on top of nuxt-auth-utils sealed-cookie sessions.
// Set NUXT_SESSION_PASSWORD (32+ chars) in production; dev generates one into .env.
export default defineNuxtConfig({
  modules: ['nuxt-auth-utils']
})
