import { attentionCount } from '#layers/ideas/app/utils/idea-display'
import { boardHints, ideaKeys, refreshIdeas, useIdeaBoardQuery } from '#layers/ideas/app/composables/useIdeas'
import { batchChanges } from '#layers/ideas/app/utils/board-refresh'
import { drainOnline } from '#layers/ideas/app/composables/useIdeaQueue'
import { openCaptureBox } from '#layers/ideas/app/composables/useCaptureBox'
import { registerLiveHandler } from '#layers/core/app/utils/live'
import { registerProjectSection } from '#layers/workspace/app/utils/project-extensions'

/**
 * Ideas in the app (M4 S7, S8): the sidebar link with its badge, the palette commands ("Capture
 * idea", shift C; "Go to ideas", G then I), live idea data, and the capture queue's send on
 * opening a workspace and on `online`. A plugin, so the shell doesn't need to know about ideas.
 */
/** How long live idea changes are collected before one refresh. */
const LIVE_BATCH_MS = 250

export default defineNuxtPlugin({
  name: 'ideas:setup',
  setup() {
    const nuxtApp = useNuxtApp()
    const route = useRoute()
    const queryCache = useQueryCache()
    // A burst of live changes (an agent run writes many) is one refresh, which loads again only
    // the details of the ideas that changed (follow-up R4-002).
    const liveChange = batchChanges(LIVE_BATCH_MS, (slug, ids) => {
      boardHints.changed(slug, ids)
      void queryCache.invalidateQueries({ key: ideaKeys.root(slug) })
    })

    // Workspace changes (a project deleted) and resyncs refresh ideas too, every detail included.
    // The key is asked for only to refresh it.
    registerWorkspaceData('ideas', (slug) => {
      boardHints.all(slug)
      return ideaKeys.root(slug)
    })
    registerLiveHandler('ideas', { onChange: (change, slug) => liveChange(slug, change.ideaId), onResync: slug => void refreshIdeas(queryCache, slug) })
    // Opening a workspace opens its stream without a resync: changes made while this tab was
    // elsewhere were never announced here, so the next board fetch loads every detail. Notes saved
    // on this device for it go out then too, from any page (backlog C5).
    watch(() => route.params.workspace, (slug) => {
      if (typeof slug === 'string' && slug) boardHints.all(slug)
      drainOnline(nuxtApp, slug)
    }, { immediate: true })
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
