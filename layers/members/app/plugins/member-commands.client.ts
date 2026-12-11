/**
 * Puts the members page in the command palette. A plugin, so the shell (workspace
 * layer) doesn't need to know about members or invites.
 */
export default defineNuxtPlugin({
  name: 'members:commands',
  setup() {
    const route = useRoute()
    registerCommands('members:navigation', () => {
      const slug = route.params.workspace
      const to = `/${slug}/settings/members`
      return {
        id: 'members',
        label: 'Members',
        order: 29,
        items: typeof slug === 'string' && slug
          ? [
              { id: 'go-members', label: 'Open members', icon: 'i-lucide-users', to },
              { id: 'go-invite', label: 'Invite people', icon: 'i-lucide-user-plus', to }
            ]
          : []
      }
    })
  }
})
