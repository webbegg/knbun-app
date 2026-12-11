const GUEST_ONLY = new Set(['/login', '/signup'])

// Client-side guard for UX only; every API route enforces the session itself.
export default defineNuxtRouteMiddleware((to) => {
  const { loggedIn } = useUserSession()

  // Verification links work signed in or not: they may open in another browser.
  if (to.path.startsWith('/verify-email/')) {
    return
  }
  if (GUEST_ONLY.has(to.path)) {
    return loggedIn.value ? navigateTo('/') : undefined
  }
  if (!loggedIn.value) {
    return navigateTo({ path: '/login', query: to.fullPath !== '/' ? { redirect: to.fullPath } : undefined })
  }
})
