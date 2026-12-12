import type { MaybeRefOrGetter } from 'vue'
import type { CreateIssueInput, UpdateIssueInput } from '#layers/issues/shared/domain'
import type { CommentInput } from '#layers/issues/shared/detail'
import type { Issue, IssueComment, TimelineEntry } from '#layers/issues/shared/types'
import { parseLiveChange } from '#layers/issues/shared/events'
import { workspaceKeys } from '#layers/workspace/app/composables/useWorkspaceQueries'

export const issueKeys = {
  root: ['issues'] as const,
  workspace: (slug: string) => [...issueKeys.root, slug] as const,
  team: (slug: string, teamKey: string) => [...issueKeys.workspace(slug), 'team', teamKey] as const,
  detail: (slug: string, identifier: string) => [...issueKeys.workspace(slug), 'detail', identifier.toUpperCase()] as const,
  /** Deleted issues of every team you're in. */
  trash: (slug: string) => [...issueKeys.workspace(slug), 'trash'] as const
}

/** Kept outside issueKeys so issue patches (which walk every issueKeys entry) never touch timelines. */
export const timelineKey = (slug: string, identifier: string) => ['issue-timeline', slug, identifier.toUpperCase()] as const

const api = (slug: string) => `/api/workspaces/${encodeURIComponent(slug)}`

// Module scope is safe: the app is client-only (ssr: false), one user per tab.
const writes = createWriteGate()

/**
 * Starts a local write. A refetch already in flight would land with the row from
 * before the write and wipe the optimistic change, so it is cancelled now and
 * redone once every local write has settled. Call the returned function when done.
 */
function beginWrite(queryCache: ReturnType<typeof useQueryCache>, key: readonly string[]) {
  const done = writes.begin()
  for (const entry of queryCache.getEntries({ key: [...key] })) {
    if (entry.asyncStatus.value === 'loading') {
      queryCache.cancel(entry)
      writes.whenIdle(JSON.stringify(entry.key), () => queryCache.invalidateQueries({ key: entry.key, exact: true }))
    }
  }
  return done
}

/**
 * Live updates for one workspace: other people's (and other tabs') changes refresh
 * the affected queries. Refreshes wait for this tab's own writes to settle.
 * Workspace-wide data (labels, projects) is refreshed through the queries other layers
 * registered with registerWorkspaceData.
 */
export function useIssueLiveUpdates(slug: MaybeRefOrGetter<string | undefined>) {
  const queryCache = useQueryCache()
  const refresh = (key: readonly string[]) => writes.whenIdle(JSON.stringify(key), () => queryCache.invalidateQueries({ key: [...key] }))

  // The server skips this tab's own changes (`client`); their results are already in the cache.
  useEventStream(() => {
    const current = toValue(slug)
    return current ? `${api(current)}/events?client=${encodeURIComponent(tabClientId)}` : null
  }, {
    onMessage(raw) {
      const event = parseLiveChange(raw)
      const current = toValue(slug)
      if (!event || !current) {
        return
      }
      if (event.scope === 'workspace') {
        refresh(workspaceKeys.shell(current))
        workspaceDataKeys(current).forEach(refresh)
        // A label or project was deleted: it left its issues, and their activity names it.
        if (event.issues) {
          refresh(issueKeys.workspace(current))
          refresh(['issue-timeline', current])
        }
        return
      }
      if (event.scope === 'issue') {
        refresh(issueKeys.team(current, event.teamKey))
        refresh(issueKeys.detail(current, event.identifier))
        // A delete or restore moves it in or out of the trash.
        refresh(issueKeys.trash(current))
      }
      refresh(timelineKey(current, event.identifier))
    },
    // Also after the server ends the stream because this user joined or left a team:
    // the shell (sidebar teams, assignable members) may have changed too.
    onResync() {
      const current = toValue(slug)
      if (current) {
        refresh(workspaceKeys.shell(current))
        workspaceDataKeys(current).forEach(refresh)
        refresh(issueKeys.workspace(current))
        refresh(['issue-timeline', current])
      }
    }
  })
}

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

export function useTrashQuery(slug: MaybeRefOrGetter<string>) {
  return useQuery({
    key: () => issueKeys.trash(toValue(slug)),
    query: () => $fetch<Issue[]>(`${api(toValue(slug))}/trash`)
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

/** Patches every cached issue for which `patchFor` returns a patch. */
function patchCachedIssues(queryCache: ReturnType<typeof useQueryCache>, slug: string, patchFor: (issue: Issue) => Partial<Issue> | undefined) {
  const apply = (issue: Issue) => {
    const patch = patchFor(issue)
    return patch ? { ...issue, ...patch } : issue
  }
  queryCache.setQueriesData<Issue[] | Issue | undefined>({ key: issueKeys.workspace(slug) }, cached =>
    Array.isArray(cached) ? cached.map(apply) : cached && apply(cached))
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
      const done = beginWrite(queryCache, issueKeys.workspace(toValue(slug)))
      patchCachedIssue(queryCache, toValue(slug), issue.id, patch)
      return { previous, done }
    },
    onSuccess: (saved) => {
      patchCachedIssue(queryCache, toValue(slug), saved.id, saved)
    },
    onSettled: (_saved, _error, { issue }, context) => {
      context?.done?.()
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

/**
 * Delete (to the trash) and restore. Deleting leaves the team lists at once and marks
 * an open issue page as deleted; restoring refetches, since the issue may be in no cache.
 */
export function useTrashMutations(slug: MaybeRefOrGetter<string>) {
  const queryCache = useQueryCache()
  const toast = useToast()
  const url = (issue: Issue, path = '') => `${api(toValue(slug))}/issues/${encodeURIComponent(issue.identifier)}${path}`
  const teamLists = () => [...issueKeys.workspace(toValue(slug)), 'team']
  const settle = (done?: () => void) => {
    done?.()
    queryCache.invalidateQueries({ key: issueKeys.trash(toValue(slug)) })
  }

  const remove = useMutation({
    mutation: (issue: Issue) => $fetch<Issue>(url(issue), { method: 'DELETE' }),
    onMutate: (issue) => {
      const done = beginWrite(queryCache, issueKeys.workspace(toValue(slug)))
      queryCache.setQueriesData<Issue[] | undefined>({ key: teamLists() }, list => list?.filter(i => i.id !== issue.id))
      // Sub-issues read as top-level while their parent is in the trash, as the server says.
      patchCachedIssues(queryCache, toValue(slug), i => i.parentId === issue.id ? { parentId: null } : undefined)
      patchCachedIssue(queryCache, toValue(slug), issue.id, { deletedAt: Date.now() })
      return { done }
    },
    onSuccess: saved => patchCachedIssue(queryCache, toValue(slug), saved.id, saved),
    onSettled: (_data, _error, _issue, context) => settle(context?.done),
    onError: (error, issue) => {
      queryCache.invalidateQueries({ key: issueKeys.workspace(toValue(slug)) })
      toast.add({ title: `Couldn't delete ${issue.identifier}`, description: errorMessage(error), color: 'error' })
    }
  })

  const restore = useMutation({
    mutation: (issue: Issue) => $fetch<Issue>(url(issue, '/restore'), { method: 'POST' }),
    onMutate: () => ({ done: writes.begin() }),
    onSuccess: (saved) => {
      patchCachedIssue(queryCache, toValue(slug), saved.id, saved)
      queryCache.invalidateQueries({ key: teamLists() })
    },
    onSettled: (_data, _error, _issue, context) => settle(context?.done),
    onError: (error, issue) => {
      toast.add({ title: `Couldn't restore ${issue.identifier}`, description: errorMessage(error), color: 'error' })
    }
  })

  return { remove: remove.mutateAsync, restore: restore.mutateAsync }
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
    onMutate: ({ draft }) => {
      setTimeline(entries => [...entries, draft])
      return { done: writes.begin() }
    },
    onSuccess: (saved, { draft }) => setTimeline(entries => entries.map(e => e.id === draft.id ? { kind: 'comment', ...saved } : e)),
    onSettled: (_data, _error, _vars, context) => context?.done?.(),
    onError: recover('Couldn\'t post the comment')
  })

  const edit = useMutation({
    mutation: ({ id, input }: { id: string, input: CommentInput }) =>
      $fetch<IssueComment>(url(`/${encodeURIComponent(id)}`), { method: 'PATCH', body: input }),
    onMutate: ({ id, input }) => {
      setTimeline(entries => entries.map(e => e.id === id && e.kind === 'comment' ? { ...e, body: input.body } : e))
      return { done: writes.begin() }
    },
    onSuccess: saved => setTimeline(entries => entries.map(e => e.id === saved.id ? { kind: 'comment', ...saved } : e)),
    onSettled: (_data, _error, _vars, context) => context?.done?.(),
    onError: recover('Couldn\'t edit the comment')
  })

  const remove = useMutation({
    mutation: (id: string) => $fetch(url(`/${encodeURIComponent(id)}`), { method: 'DELETE' }),
    onMutate: (id) => {
      setTimeline(entries => entries.filter(e => e.id !== id))
      return { done: writes.begin() }
    },
    onSettled: (_data, _error, _vars, context) => context?.done?.(),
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
      const done = beginWrite(queryCache, issueKeys.team(toValue(slug), teamKey))
      queryCache.setQueryData<Issue[]>(issueKeys.team(toValue(slug), teamKey), list => [...list ?? [], draft])
      return { done }
    },
    onSettled: (_data, _error, _vars, context) => context?.done?.(),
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
