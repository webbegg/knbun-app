/**
 * Puts the members page in the command palette. A plugin, so the shell (workspace
 * layer) doesn't need to know about members or invites.
 */
export default defineNuxtPlugin({
  name: 'members:commands',
  setup() {
    const route = useRoute()
    const roleIn = useCachedRole()
    registerCommands('members:navigation', () => {
      const slug = route.params.workspace
      const to = `/${slug}/settings/members`
      const role = typeof slug === 'string' ? roleIn(slug) : undefined
      return {
        id: 'members',
        label: 'Members',
        order: 29,
        items: typeof slug === 'string' && slug
          ? [
              { id: 'go-members', label: 'Open members', icon: 'i-lucide-users', to },
              // Members can't invite: the page doesn't show them the form.
              ...role && role !== 'member' ? [{ id: 'go-invite', label: 'Invite people', icon: 'i-lucide-user-plus', to }] : []
            ]
          : []
      }
    })
  }
})
