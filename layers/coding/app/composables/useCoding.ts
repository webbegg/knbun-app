import type { MaybeRefOrGetter } from 'vue'
import { sessionKeys } from '#layers/agents/app/composables/useSessions'
import type { CreatedServerSession } from '#layers/agents/shared/sessions'

export const codingKeys = {
  root: (slug: string) => ['coding', slug] as const,
  diff: (slug: string, sessionId: string) => [...codingKeys.root(slug), 'diff', sessionId] as const
}

/** A coding session's changes against its base (M6 S5); off while `sessionId` is null. */
export function useCodingDiffQuery(slug: MaybeRefOrGetter<string>, sessionId: MaybeRefOrGetter<string | null>) {
  const api = useApiClient()
  return useQuery({
    key: () => codingKeys.diff(toValue(slug), toValue(sessionId) ?? ''),
    enabled: () => toValue(slug) !== '' && toValue(sessionId) !== null,
    query: () => api.coding.diff({ params: { slug: toValue(slug), sessionId: toValue(sessionId)! } })
  })
}

/**
 * Starting a coding session on an issue, Open PR and Discard (owners and admins, M6 S5, S6).
 * Each refreshes the sessions and coding queries; Open PR also the issue's timeline (its comment).
 */
export function useCodingActions(slug: MaybeRefOrGetter<string>) {
  const api = useApiClient()
  const queryCache = useQueryCache()
  const refresh = () => Promise.all([
    queryCache.invalidateQueries({ key: sessionKeys.root(toValue(slug)) }),
    queryCache.invalidateQueries({ key: codingKeys.root(toValue(slug)) })
  ])

  const start = useMutation({
    mutation: async ({ identifier, prompt, confirmNotReady }: { identifier: string, prompt?: string, confirmNotReady?: boolean }) =>
      await api.coding.start({ params: { slug: toValue(slug), identifier }, payload: { ...prompt ? { prompt } : {}, ...confirmNotReady ? { confirmNotReady } : {} } }) as CreatedServerSession,
    onSettled: refresh
  })
  const openPr = useMutation({
    mutation: ({ sessionId, title, body }: { sessionId: string, title?: string, body?: string }) =>
      api.coding.openPr({ params: { slug: toValue(slug), sessionId }, payload: { ...title ? { title } : {}, ...body ? { body } : {} } }),
    onSettled: () => Promise.all([refresh(), queryCache.invalidateQueries({ key: ['issue-timeline', toValue(slug)] })])
  })
  const discard = useMutation({
    mutation: (sessionId: string) => api.coding.discard({ params: { slug: toValue(slug), sessionId } }),
    onSettled: refresh
  })
  return { start, openPr, discard }
}

/** A refused request's message and `reason` (409s carry one), for toasts and branching. */
export function failureOf(cause: unknown): { message: string | undefined, reason: string | undefined } {
  const failure = cause as { data?: { statusMessage?: string, message?: string, data?: { reason?: string } }, statusMessage?: string }
  return { message: failure.data?.statusMessage ?? failure.data?.message ?? failure.statusMessage, reason: failure.data?.data?.reason }
}
