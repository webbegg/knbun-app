import type { MaybeRefOrGetter } from 'vue'
import type { CreateIssueInput, UpdateIssueInput } from '#layers/issues/shared/domain'
import type { Issue } from '#layers/issues/shared/types'

export const issueKeys = {
  root: ['issues'] as const,
  workspace: (slug: string) => [...issueKeys.root, slug] as const,
  team: (slug: string, teamKey: string) => [...issueKeys.workspace(slug), 'team', teamKey] as const,
  detail: (slug: string, identifier: string) => [...issueKeys.workspace(slug), 'detail', identifier.toUpperCase()] as const
}

const api = (slug: string) => `/api/workspaces/${encodeURIComponent(slug)}`

export function useTeamIssuesQuery(slug: MaybeRefOrGetter<string>, teamKey: MaybeRefOrGetter<string>) {
  return useQuery({
    key: () => issueKeys.team(toValue(slug), toValue(teamKey)),
    query: () => $fetch<Issue[]>(`${api(toValue(slug))}/teams/${encodeURIComponent(toValue(teamKey))}/issues`)
  })
}

export function useIssueQuery(slug: MaybeRefOrGetter<string>, identifier: MaybeRefOrGetter<string>) {
  return useQuery({
    key: () => issueKeys.detail(toValue(slug), toValue(identifier)),
    query: () => $fetch<Issue>(`${api(toValue(slug))}/issues/${encodeURIComponent(toValue(identifier))}`)
  })
}

/** Patches one issue wherever it is cached: team lists and its detail entry. */
function patchCachedIssue(queryCache: ReturnType<typeof useQueryCache>, slug: string, id: string, patch: Partial<Issue>) {
  queryCache.setQueriesData<Issue[] | Issue | undefined>({ key: issueKeys.workspace(slug) }, (cached) => {
    if (Array.isArray(cached)) {
      return cached.map(issue => issue.id === id ? { ...issue, ...patch } : issue)
    }
    return cached?.id === id ? { ...cached, ...patch } : cached
  })
}

function errorMessage(error: unknown) {
  const data = (error as { data?: { statusMessage?: string, message?: string } })?.data
  return data?.statusMessage ?? data?.message ?? 'Something went wrong'
}

/**
 * Optimistic property updates: the cache changes before the request, so the
 * UI never waits. On failure only the patched fields roll back.
 */
export function useUpdateIssueMutation(slug: MaybeRefOrGetter<string>) {
  const queryCache = useQueryCache()
  const toast = useToast()

  return useMutation({
    mutation: ({ issue, patch }: { issue: Issue, patch: UpdateIssueInput }) =>
      $fetch<Issue>(`${api(toValue(slug))}/issues/${encodeURIComponent(issue.identifier)}`, { method: 'PATCH', body: patch }),

    onMutate: ({ issue, patch }) => {
      const previous = Object.fromEntries(Object.keys(patch).map(key => [key, issue[key as keyof Issue]])) as Partial<Issue>
      patchCachedIssue(queryCache, toValue(slug), issue.id, patch)
      return { previous }
    },
    onSuccess: (saved) => {
      patchCachedIssue(queryCache, toValue(slug), saved.id, saved)
    },
    onError: (error, { issue }, { previous }) => {
      if (previous) {
        patchCachedIssue(queryCache, toValue(slug), issue.id, previous)
      }
      toast.add({ title: `Couldn't update ${issue.identifier}`, description: errorMessage(error), color: 'error' })
    }
  })
}

/** Optimistic create: a draft row shows up immediately and is swapped for the saved issue. */
export function useCreateIssueMutation(slug: MaybeRefOrGetter<string>) {
  const queryCache = useQueryCache()
  const toast = useToast()

  return useMutation({
    mutation: ({ teamKey, input }: { teamKey: string, input: CreateIssueInput, draft: Issue }) =>
      $fetch<Issue>(`${api(toValue(slug))}/teams/${encodeURIComponent(teamKey)}/issues`, { method: 'POST', body: input }),

    onMutate: ({ teamKey, draft }) => {
      queryCache.setQueryData<Issue[]>(issueKeys.team(toValue(slug), teamKey), list => [...list ?? [], draft])
    },
    onSuccess: (saved, { teamKey, draft }) => {
      queryCache.setQueryData<Issue[]>(issueKeys.team(toValue(slug), teamKey), list => (list ?? []).map(i => i.id === draft.id ? saved : i))
      toast.add({ title: `Created ${saved.identifier}`, description: saved.title, icon: 'i-lucide-circle-check' })
    },
    onError: (error, { teamKey, draft }) => {
      queryCache.setQueryData<Issue[]>(issueKeys.team(toValue(slug), teamKey), list => (list ?? []).filter(i => i.id !== draft.id))
      toast.add({ title: 'Couldn\'t create the issue', description: errorMessage(error), color: 'error' })
    }
  })
}
