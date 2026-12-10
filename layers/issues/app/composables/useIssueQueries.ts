import type { MaybeRefOrGetter } from 'vue'
import type { CreateIssueInput, UpdateIssueInput } from '#layers/issues/shared/domain'
import type { CommentInput } from '#layers/issues/shared/detail'
import type { Issue, IssueComment, TimelineEntry } from '#layers/issues/shared/types'

export const issueKeys = {
  root: ['issues'] as const,
  workspace: (slug: string) => [...issueKeys.root, slug] as const,
  team: (slug: string, teamKey: string) => [...issueKeys.workspace(slug), 'team', teamKey] as const,
  detail: (slug: string, identifier: string) => [...issueKeys.workspace(slug), 'detail', identifier.toUpperCase()] as const
}

/** Kept outside issueKeys so issue patches (which walk every issueKeys entry) never touch timelines. */
export const timelineKey = (slug: string, identifier: string) => ['issue-timeline', slug, identifier.toUpperCase()] as const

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

export function useIssueTimelineQuery(slug: MaybeRefOrGetter<string>, identifier: MaybeRefOrGetter<string>) {
  return useQuery({
    key: () => timelineKey(toValue(slug), toValue(identifier)),
    query: () => $fetch<TimelineEntry[]>(`${api(toValue(slug))}/issues/${encodeURIComponent(toValue(identifier))}/timeline`)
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
    onSettled: (_saved, _error, { issue }) => {
      // The server recorded the change as activity.
      queryCache.invalidateQueries({ key: timelineKey(toValue(slug), issue.identifier) })
    },
    onError: (error, { issue }, { previous }) => {
      if (previous) {
        patchCachedIssue(queryCache, toValue(slug), issue.id, previous)
      }
      toast.add({ title: `Couldn't update ${issue.identifier}`, description: errorMessage(error), color: 'error' })
    }
  })
}

type CommentEntry = Extract<TimelineEntry, { kind: 'comment' }>

/**
 * Add, edit and delete comments on one issue. Each applies to the cached
 * timeline first; on failure the timeline is refetched from the server.
 */
export function useCommentMutations(slug: MaybeRefOrGetter<string>, identifier: MaybeRefOrGetter<string>) {
  const queryCache = useQueryCache()
  const toast = useToast()
  const key = () => timelineKey(toValue(slug), toValue(identifier))
  const url = (path = '') => `${api(toValue(slug))}/issues/${encodeURIComponent(toValue(identifier))}/comments${path}`
  // Cancel any timeline fetch in flight first: its older response would drop the optimistic entry.
  const setTimeline = (fn: (entries: TimelineEntry[]) => TimelineEntry[]) => {
    queryCache.cancelQueries({ key: key() })
    queryCache.setQueryData<TimelineEntry[]>(key(), entries => fn(entries ?? []))
  }
  const recover = (title: string) => (error: unknown) => {
    queryCache.invalidateQueries({ key: key() })
    toast.add({ title, description: errorMessage(error), color: 'error' })
  }

  const add = useMutation({
    mutation: ({ input }: { input: CommentInput, draft: CommentEntry }) =>
      $fetch<IssueComment>(url(), { method: 'POST', body: input }),
    onMutate: ({ draft }) => setTimeline(entries => [...entries, draft]),
    onSuccess: (saved, { draft }) => setTimeline(entries => entries.map(e => e.id === draft.id ? { kind: 'comment', ...saved } : e)),
    onError: recover('Couldn\'t post the comment')
  })

  const edit = useMutation({
    mutation: ({ id, input }: { id: string, input: CommentInput }) =>
      $fetch<IssueComment>(url(`/${encodeURIComponent(id)}`), { method: 'PATCH', body: input }),
    onMutate: ({ id, input }) => setTimeline(entries => entries.map(e => e.id === id && e.kind === 'comment' ? { ...e, body: input.body } : e)),
    onSuccess: saved => setTimeline(entries => entries.map(e => e.id === saved.id ? { kind: 'comment', ...saved } : e)),
    onError: recover('Couldn\'t edit the comment')
  })

  const remove = useMutation({
    mutation: (id: string) => $fetch(url(`/${encodeURIComponent(id)}`), { method: 'DELETE' }),
    onMutate: id => setTimeline(entries => entries.filter(e => e.id !== id)),
    onError: recover('Couldn\'t delete the comment')
  })

  return { add: add.mutateAsync, edit: edit.mutate, remove: remove.mutate }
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
