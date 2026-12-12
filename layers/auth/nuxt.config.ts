// Auth layer: email/password accounts with sealed-cookie sessions (server/session).
// NUXT_SESSION_PASSWORD (32+ characters) seals the cookie. It is required in every
// environment, dev included: the server refuses to start without it.
export default defineNuxtConfig({
  runtimeConfig: {
    session: {
      password: ''
    }
  }
})
