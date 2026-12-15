import type { MaybeRefOrGetter } from 'vue'
import { issueKeys } from '#layers/issues/app/composables/useIssueQueries'

/** Readiness queries, beside the issue queries (an issue patch never walks them). */
export const readinessKeys = {
  root: (slug: string) => ['readiness', slug] as const,
  issue: (slug: string, identifier: string) => [...readinessKeys.root(slug), 'issue', identifier.toUpperCase()] as const,
  proposal: (slug: string, identifier: string) => [...readinessKeys.root(slug), 'proposal', identifier.toUpperCase()] as const,
  team: (slug: string, teamKey: string) => [...readinessKeys.root(slug), 'team', teamKey.toUpperCase()] as const,
  suggestions: (slug: string, identifier: string) => [...readinessKeys.root(slug), 'suggestions', identifier.toUpperCase()] as const
}

/** The issue's triage suggestions that still apply (M5 S6). */
export function useSuggestionsQuery(slug: MaybeRefOrGetter<string>, identifier: MaybeRefOrGetter<string>) {
  const api = useApiClient()
  return useQuery({
    key: () => readinessKeys.suggestions(toValue(slug), toValue(identifier)),
    enabled: () => toValue(slug) !== '' && toValue(identifier) !== '',
    query: () => api.readiness.suggestions({ params: { slug: toValue(slug), identifier: toValue(identifier) } })
  })
}

/** Accepting or dismissing a triage suggestion; an accept changed the issue, so it refetches too. */
export function useSuggestionActions(slug: MaybeRefOrGetter<string>, identifier: MaybeRefOrGetter<string>) {
  const api = useApiClient()
  const queryCache = useQueryCache()
  const params = (suggestionId: string) => ({ slug: toValue(slug), identifier: toValue(identifier), suggestionId })
  const refresh = () => queryCache.invalidateQueries({ key: readinessKeys.suggestions(toValue(slug), toValue(identifier)) })
  const accept = useMutation({
    mutation: (suggestionId: string) => api.readiness.acceptSuggestion({ params: params(suggestionId) }),
    onSettled: () => Promise.all([refresh(), queryCache.invalidateQueries({ key: issueKeys.workspace(toValue(slug)) }), queryCache.invalidateQueries({ key: ['issue-timeline', toValue(slug)] })])
  })
  const dismiss = useMutation({
    mutation: (suggestionId: string) => api.readiness.dismissSuggestion({ params: params(suggestionId) }),
    onSettled: refresh
  })
  return { accept, dismiss }
}

/** The issue's readiness, or null when it was never checked. */
export function useIssueReadinessQuery(slug: MaybeRefOrGetter<string>, identifier: MaybeRefOrGetter<string>) {
  const api = useApiClient()
  return useQuery({
    key: () => readinessKeys.issue(toValue(slug), toValue(identifier)),
    enabled: () => toValue(slug) !== '' && toValue(identifier) !== '',
    query: () => api.readiness.get({ params: { slug: toValue(slug), identifier: toValue(identifier) } })
  })
}

/** The issue's pending description proposal, or null. */
export function useDescriptionProposalQuery(slug: MaybeRefOrGetter<string>, identifier: MaybeRefOrGetter<string>) {
  const api = useApiClient()
  return useQuery({
    key: () => readinessKeys.proposal(toValue(slug), toValue(identifier)),
    enabled: () => toValue(slug) !== '' && toValue(identifier) !== '',
    query: () => api.readiness.proposal({ params: { slug: toValue(slug), identifier: toValue(identifier) } })
  })
}

/** A team's verdicts by issue id: one request per team, shared by every row, card and the filter. */
export function useTeamVerdictsQuery(slug: MaybeRefOrGetter<string>, teamKey: MaybeRefOrGetter<string>) {
  const api = useApiClient()
  return useQuery({
    key: () => readinessKeys.team(toValue(slug), toValue(teamKey)),
    enabled: () => toValue(slug) !== '' && toValue(teamKey) !== '',
    query: () => api.readiness.team({ params: { slug: toValue(slug), teamKey: toValue(teamKey) } })
  })
}

/** Check readiness, Research this, and deciding the proposed description. */
export function useReadinessActions(slug: MaybeRefOrGetter<string>, identifier: MaybeRefOrGetter<string>) {
  const api = useApiClient()
  const queryCache = useQueryCache()
  const params = () => ({ slug: toValue(slug), identifier: toValue(identifier) })
  const refresh = () => queryCache.invalidateQueries({ key: readinessKeys.root(toValue(slug)) })

  const check = useMutation({
    mutation: () => api.readiness.check({ params: params() }),
    onSuccess: view => queryCache.setQueryData(readinessKeys.issue(toValue(slug), toValue(identifier)), view)
  })
  const research = useMutation({
    mutation: () => api.readiness.research({ params: params() })
  })
  const accept = useMutation({
    mutation: ({ proposalId, description }: { proposalId: string, description?: string }) =>
      api.readiness.accept({ params: { ...params(), proposalId }, payload: description === undefined ? {} : { description } }),
    // This tab's own change does not come back over the stream: the issue and its readiness refetch here.
    onSettled: () => Promise.all([refresh(), queryCache.invalidateQueries({ key: issueKeys.workspace(toValue(slug)) })])
  })
  const reject = useMutation({
    mutation: ({ proposalId, reason }: { proposalId: string, reason?: string }) =>
      api.readiness.reject({ params: { ...params(), proposalId }, payload: reason ? { reason } : {} }),
    onSettled: refresh
  })
  return { check, research, accept, reject }
}
