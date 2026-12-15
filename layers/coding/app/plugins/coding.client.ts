import { defineAsyncComponent } from 'vue'
import { registerSessionPanel } from '#layers/agents/app/utils/session-extensions'
import { registerIssueAction } from '#layers/workspace/app/utils/issue-extensions'

/**
 * Coding sessions in the app (M6 S6): "Start coding" in an issue's header, and Changes beside a
 * coding session's conversation (the diff, Open PR and Discard). Through the issues' and the
 * agents' extension points, so neither layer knows coding.
 */
export default defineNuxtPlugin({
  name: 'coding',
  setup() {
    registerIssueAction({ id: 'start-coding', order: 12, component: defineAsyncComponent(() => import('../components/CodingStartAction.vue')) })
    registerSessionPanel({
      id: 'changes',
      label: 'Changes',
      icon: 'i-lucide-git-compare',
      order: 10,
      kinds: ['coding'],
      component: defineAsyncComponent(() => import('../components/CodingChanges.vue'))
    })
  }
})
