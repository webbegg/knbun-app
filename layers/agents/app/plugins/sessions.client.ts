import { defineAsyncComponent } from 'vue'
import { sessionKeys, useSessionsQuery } from '#layers/agents/app/composables/useSessions'
import { needsInputCount } from '#layers/agents/app/utils/workbench'
import { registerLiveHandler } from '#layers/core/app/utils/live'
import { registerIssueAction } from '#layers/workspace/app/utils/issue-extensions'
import { registerProjectSection } from '#layers/workspace/app/utils/project-extensions'

/**
 * Agent sessions in the app (M2 S7, S9): the Workbench link (with a "needs input" badge),
 * "Open session" on issues and projects, and live session data. A plugin, so the shell,
 * issues and projects don't need to know about sessions.
 */
export default defineNuxtPlugin({
  name: 'agents:sessions',
  setup() {
    const route = useRoute()
    const queryCache = useQueryCache()
    const refresh = (slug: string) => queryCache.invalidateQueries({ key: sessionKeys.root(slug) })

    // Workspace changes (an agent removed, a project deleted) and resyncs refresh sessions too.
    registerWorkspaceData('sessions', sessionKeys.root)
    registerLiveHandler('sessions', { onChange: (_change, slug) => void refresh(slug), onResync: slug => void refresh(slug) })
    registerSidebarLink({
      id: 'workbench',
      label: 'Workbench',
      icon: 'i-lucide-bot',
      path: 'workbench',
      order: 12,
      useBadge: (slug) => {
        const { data } = useSessionsQuery(slug)
        return computed(() => needsInputCount(data.value))
      }
    })
    registerIssueAction({ id: 'open-session', order: 10, component: defineAsyncComponent(() => import('../components/SessionIssueAction.vue')) })
    registerProjectSection({ id: 'sessions', order: 20, component: defineAsyncComponent(() => import('../components/SessionProjectSection.vue')) })
    registerCommands('agents:workbench', () => {
      const slug = route.params.workspace
      return {
        id: 'workbench',
        label: 'Workbench',
        order: 29,
        items: typeof slug === 'string' && slug
          ? [{ id: 'go-workbench', label: 'Go to the Workbench', icon: 'i-lucide-bot', to: `/${slug}/workbench` }]
          : []
      }
    })
  }
})
