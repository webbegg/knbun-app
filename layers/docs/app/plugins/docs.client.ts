import { defineAsyncComponent } from 'vue'
import { docKeys } from '#layers/docs/app/composables/useDocs'
import { registerLiveHandler } from '#layers/core/app/utils/live'
import { registerProjectDeleteWarning, registerProjectSection } from '#layers/workspace/app/utils/project-extensions'

/**
 * Puts Documents in the sidebar, the command palette and the project page, and keeps
 * document data live. A plugin, so the shell and the projects layer don't need to know about docs.
 */
export default defineNuxtPlugin({
  name: 'docs:setup',
  setup() {
    const route = useRoute()
    const api = useApiClient()
    const queryCache = useQueryCache()
    const refresh = (slug: string) => queryCache.invalidateQueries({ key: docKeys.root(slug) })

    // Workspace changes (a project deleted, with its documents) and resyncs refresh docs too.
    registerWorkspaceData('docs', docKeys.root)
    registerLiveHandler('docs', { onChange: (_change, slug) => void refresh(slug), onResync: slug => void refresh(slug) })
    registerSidebarLink({ id: 'docs', label: 'Documents', icon: 'i-lucide-file-text', path: 'docs', order: 11 })
    registerProjectSection({ id: 'docs', order: 10, component: defineAsyncComponent(() => import('../components/DocProjectSection.vue')) })
    registerProjectDeleteWarning('docs', async (slug, projectId) => {
      const count = (await api.docs.list({ params: { slug }, query: { projectId } })).length
      return count === 0 ? null : `Its ${count === 1 ? 'document is' : `${count} documents are`} deleted with it.`
    })
    registerCommands('docs:navigation', () => {
      const slug = route.params.workspace
      const to = `/${slug}/docs`
      return {
        id: 'docs',
        label: 'Documents',
        order: 26,
        items: typeof slug === 'string' && slug
          ? [
              { id: 'go-docs', label: 'Go to documents', icon: 'i-lucide-file-text', shortcut: 'g-d', to },
              { id: 'create-doc', label: 'New document', icon: 'i-lucide-file-plus', to: `${to}?new=1` }
            ]
          : []
      }
    })
  }
})
