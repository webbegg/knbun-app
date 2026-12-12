import { labelKeys } from '#layers/labels/app/composables/useLabels'

/**
 * Puts the labels page in the command palette, and keeps the labels list live. A plugin,
 * so the shell (workspace layer) doesn't need to know about label management.
 */
export default defineNuxtPlugin({
  name: 'labels:commands',
  setup() {
    const route = useRoute()
    registerWorkspaceData('labels', labelKeys.list)
    registerCommands('labels:navigation', () => {
      const slug = route.params.workspace
      const to = `/${slug}/settings/labels`
      return {
        id: 'labels',
        label: 'Labels',
        order: 30,
        items: typeof slug === 'string' && slug
          ? [
              { id: 'go-labels', label: 'Manage labels', icon: 'i-lucide-tags', to },
              { id: 'create-label', label: 'Create label', icon: 'i-lucide-plus', to: `${to}?new=1` }
            ]
          : []
      }
    })
  }
})
