import { defineAsyncComponent } from 'vue'
import { registerIssueChangeListener } from '#layers/core/app/utils/live'
import { registerIssueBadge, registerIssueFilter, registerIssueSection } from '#layers/workspace/app/utils/issue-extensions'
import { READINESS_FILTER_OPTIONS, matchesReadiness } from '#layers/readiness/app/utils/readiness-display'
import { readinessKeys, useTeamVerdictsQuery } from '#layers/readiness/app/composables/useReadiness'

/**
 * Readiness in the app (M5 S4): the issue page's Readiness section, the "Needs info" badge on
 * rows and cards, and the Readiness filter, added through the issues extension points so the
 * issues layer never knows readiness. Readiness changes arrive on the `issue` scope.
 */
export default defineNuxtPlugin({
  name: 'readiness',
  setup() {
    const queryCache = useQueryCache()

    registerIssueSection({ id: 'triage', order: 5, component: defineAsyncComponent(() => import('../components/TriageSection.vue')) })
    registerIssueSection({ id: 'readiness', order: 10, component: defineAsyncComponent(() => import('../components/ReadinessSection.vue')) })
    registerIssueBadge({ id: 'readiness', order: 10, component: defineAsyncComponent(() => import('../components/ReadinessBadge.vue')) })
    registerIssueFilter({
      id: 'readiness',
      label: 'Readiness',
      icon: 'i-lucide-list-checks',
      options: READINESS_FILTER_OPTIONS,
      useMatcher: (slug, teamKey) => {
        const { data } = useTeamVerdictsQuery(slug, teamKey)
        return computed(() => (issueId: string, value: string) => matchesReadiness(data.value?.[issueId], value))
      }
    })
    registerIssueChangeListener('readiness', {
      onChange: ({ teamKey, identifier }, slug) => {
        void queryCache.invalidateQueries({ key: readinessKeys.issue(slug, identifier) })
        void queryCache.invalidateQueries({ key: readinessKeys.proposal(slug, identifier) })
        void queryCache.invalidateQueries({ key: readinessKeys.team(slug, teamKey) })
        void queryCache.invalidateQueries({ key: readinessKeys.suggestions(slug, identifier) })
      },
      onResync: slug => void queryCache.invalidateQueries({ key: readinessKeys.root(slug) })
    })
  }
})
