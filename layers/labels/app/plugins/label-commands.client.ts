import { labelKeys } from '#layers/labels/app/composables/useLabels'
import { defaultLabelColor } from '#layers/labels/shared/labels'
import type { LabelSummary } from '#layers/labels/shared/labels'
import { registerLabelCreator } from '#layers/issues/app/utils/label-creator'
import { workspaceKeys } from '#layers/workspace/app/composables/useWorkspaceQueries'

/**
 * Puts the labels page in the command palette, keeps the labels list live, and lets the
 * label pickers create labels. A plugin, so the shell (workspace layer) and the issues
 * layer don't need to know about label management.
 */
export default defineNuxtPlugin({
  name: 'labels:commands',
  setup() {
    const route = useRoute()
    registerWorkspaceData('labels', labelKeys.list)
    const queryCache = useQueryCache()
    registerLabelCreator(async (slug, name) => {
      const { id, color } = await $fetch<LabelSummary>(`/api/workspaces/${encodeURIComponent(slug)}/labels`, {
        method: 'POST',
        body: { name, color: defaultLabelColor(name) }
      })
      // Issue views read labels from the shell: wait for it, so the new label shows at once.
      await Promise.all([
        queryCache.invalidateQueries({ key: workspaceKeys.shell(slug) }),
        queryCache.invalidateQueries({ key: labelKeys.list(slug) })
      ])
      return { id, name, color }
    })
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
