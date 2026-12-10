/** Session actions available inside the workspace shell. */
export function useWorkspaceSession() {
  const { user, clear } = useUserSession()

  async function logOut() {
    await clear()
    // A full reload drops every cached query that belonged to this user.
    reloadNuxtApp({ path: '/login' })
  }

  return { user, logOut }
}
