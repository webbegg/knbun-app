/**
 * Puts the teams pages in the command palette. A plugin, so the shell (workspace
 * layer) doesn't need to know about team management.
 */
export default defineNuxtPlugin({
  name: 'teams:commands',
  setup() {
    const route = useRoute()
    registerCommands('teams:navigation', () => {
      const slug = route.params.workspace
      const to = `/${slug}/settings/teams`
      return {
        id: 'teams',
        label: 'Teams',
        order: 28,
        items: typeof slug === 'string' && slug
          ? [
              { id: 'go-teams', label: 'Open teams', icon: 'i-lucide-boxes', to },
              { id: 'create-team', label: 'Create team', icon: 'i-lucide-plus', to: `${to}?new=1` }
            ]
          : []
      }
    })
  }
})
