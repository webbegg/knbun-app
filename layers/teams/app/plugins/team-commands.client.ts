import { canManageTeams } from '#layers/teams/shared/teams'
import { teamKeys } from '#layers/teams/app/composables/useTeams'

/**
 * Puts the teams pages in the command palette and keeps the teams list live (archiving
 * is announced to the whole workspace). A plugin, so the shell (workspace layer) doesn't
 * need to know about team management.
 */
export default defineNuxtPlugin({
  name: 'teams:commands',
  setup() {
    const route = useRoute()
    const roleIn = useCachedRole()
    registerWorkspaceData('teams', teamKeys.list)
    registerCommands('teams:navigation', () => {
      const slug = route.params.workspace
      const to = `/${slug}/settings/teams`
      const role = typeof slug === 'string' ? roleIn(slug) : undefined
      return {
        id: 'teams',
        label: 'Teams',
        order: 28,
        items: typeof slug === 'string' && slug
          ? [
              { id: 'go-teams', label: 'Open teams', icon: 'i-lucide-boxes', to },
              // Only offered to those the server lets create teams.
              ...role && canManageTeams(role) ? [{ id: 'create-team', label: 'Create team', icon: 'i-lucide-plus', to: `${to}?new=1` }] : []
            ]
          : []
      }
    })
  }
})
