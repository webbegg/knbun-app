// Members layer: the people in a workspace and how they get there (invite links,
// and next the members page with roles). Depends on auth (users, secrets) and
// workspace (memberships, teams).
export default defineNuxtConfig({
  // An invite link is the secret: never pass it on as a Referer, even before the app's JS runs.
  routeRules: {
    '/invite/**': { headers: { 'referrer-policy': 'no-referrer' } }
  }
})
