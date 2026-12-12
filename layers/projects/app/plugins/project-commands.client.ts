import { projectKeys } from '#layers/projects/app/composables/useProjects'

/**
 * Puts Projects in the sidebar and the command palette (G then P to go there), and keeps
 * project data live. A plugin, so the shell (workspace layer) doesn't need to know about projects.
 */
export default defineNuxtPlugin({
  name: 'projects:commands',
  setup() {
    const route = useRoute()
    // The project issue lists are under the issue keys, refreshed when issues change.
    registerWorkspaceData('projects', projectKeys.root)
    registerSidebarLink({ id: 'projects', label: 'Projects', icon: 'i-lucide-boxes', path: 'projects', order: 10 })
    registerCommands('projects:navigation', () => {
      const slug = route.params.workspace
      const to = `/${slug}/projects`
      return {
        id: 'projects',
        label: 'Projects',
        order: 25,
        items: typeof slug === 'string' && slug
          ? [
              { id: 'go-projects', label: 'Go to projects', icon: 'i-lucide-boxes', shortcut: 'g-p', to },
              { id: 'create-project', label: 'Create project', icon: 'i-lucide-plus', to: `${to}?new=1` }
            ]
          : []
      }
    })
  }
})
