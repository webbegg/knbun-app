/**
 * Puts the members page in the command palette. A plugin, so the shell (workspace
 * layer) doesn't need to know about invites.
 */
export default defineNuxtPlugin({
  name: 'members:commands',
  setup() {
    const route = useRoute()
    registerCommands('members:navigation', () => {
      const slug = route.params.workspace
      return {
        id: 'members',
        label: 'Members',
        order: 29,
        items: typeof slug === 'string' && slug
          ? [{ id: 'go-invite', label: 'Invite people', icon: 'i-lucide-user-plus', to: `/${slug}/settings/members` }]
          : []
      }
    })
  }
})
