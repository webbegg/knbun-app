import { attentionCount } from '#layers/ideas/app/utils/idea-display'
import { ideaKeys, useIdeaBoardQuery } from '#layers/ideas/app/composables/useIdeas'
import { drainOnline } from '#layers/ideas/app/composables/useIdeaQueue'
import { openCaptureBox } from '#layers/ideas/app/composables/useCaptureBox'
import { registerLiveHandler } from '#layers/core/app/utils/live'
import { registerProjectSection } from '#layers/workspace/app/utils/project-extensions'

/**
 * Ideas in the app (M4 S7, S8): the sidebar link with its badge, the palette commands ("Capture
 * idea", shift C; "Go to ideas", G then I), live idea data, and the capture queue's `online`
 * send. A plugin, so the shell doesn't need to know about ideas.
 */
export default defineNuxtPlugin({
  name: 'ideas:setup',
  setup() {
    const nuxtApp = useNuxtApp()
    const route = useRoute()
    const queryCache = useQueryCache()
    const refresh = (slug: string) => queryCache.invalidateQueries({ key: ideaKeys.root(slug) })

    // Workspace changes (a project deleted) and resyncs refresh ideas too.
    registerWorkspaceData('ideas', ideaKeys.root)
    registerLiveHandler('ideas', { onChange: (_change, slug) => void refresh(slug), onResync: slug => void refresh(slug) })
    // "Related archived ideas" (S11) on the project page, which the projects layer renders through its section registry.
    registerProjectSection({ id: 'ideas', order: 30, component: defineAsyncComponent(() => import('../components/IdeaSuggestionsSection.vue')) })
    registerSidebarLink({
      id: 'ideas',
      label: 'Ideas',
      icon: 'i-lucide-lightbulb',
      path: 'ideas',
      order: 13,
      // Pending proposals plus ideas waiting for an answer.
      useBadge: (slug) => {
        const { data } = useIdeaBoardQuery(slug)
        return computed(() => attentionCount(data.value?.details ?? []))
      }
    })
    registerCommands('ideas:navigation', () => {
      const slug = route.params.workspace
      return {
        id: 'ideas',
        label: 'Ideas',
        order: 27,
        items: typeof slug === 'string' && slug
          ? [
              { id: 'capture-idea', label: 'Capture idea', icon: 'i-lucide-lightbulb', shortcut: 'shift_c', onSelect: openCaptureBox },
              { id: 'go-ideas', label: 'Go to ideas', icon: 'i-lucide-lightbulb', shortcut: 'g-i', to: `/${slug}/ideas` }
            ]
          : []
      }
    })

    // Notes waiting on this device go out as soon as the browser is back online.
    window.addEventListener('online', () => drainOnline(nuxtApp, route.params.workspace))
  }
})
