import type { MaybeRefOrGetter } from 'vue'
import type { Issue } from '#layers/issues/shared/types'
import type { CreateMilestoneInput, CreateProjectInput, EditProjectUpdateInput, ProjectSummary, ProjectUpdate, ProjectUpdateInput, UpdateMilestoneInput, UpdateProjectInput } from '#layers/projects/shared/projects'
import type { Milestone } from '#layers/workspace/shared/types'
import { issueKeys } from '#layers/issues/app/composables/useIssueQueries'
import { workspaceKeys } from '#layers/workspace/app/composables/useWorkspaceQueries'

export const projectKeys = {
  root: (slug: string) => ['projects', slug] as const,
  list: (slug: string) => [...projectKeys.root(slug), 'list'] as const,
  detail: (slug: string, id: string) => [...projectKeys.root(slug), 'detail', id] as const,
  /** Under root, so workspace changes (someone else posting) refresh them. */
  updates: (slug: string, id: string) => [...projectKeys.root(slug), 'updates', id] as const,
  /** Under the issue keys, so issue edits anywhere patch it in place too. */
  issues: (slug: string, id: string) => [...issueKeys.workspace(slug), 'project', id] as const
}

const api = (slug: string) => `/api/workspaces/${encodeURIComponent(slug)}/projects`

export function useProjectsQuery(slug: MaybeRefOrGetter<string>) {
  return useQuery({
    key: () => projectKeys.list(toValue(slug)),
    query: () => $fetch<ProjectSummary[]>(api(toValue(slug)))
  })
}

export function useProjectQuery(slug: MaybeRefOrGetter<string>, id: MaybeRefOrGetter<string>) {
  return useQuery({
    key: () => projectKeys.detail(toValue(slug), toValue(id)),
    query: () => $fetch<ProjectSummary>(`${api(toValue(slug))}/${encodeURIComponent(toValue(id))}`)
  })
}

/** The project's issues from the teams you are in. */
export function useProjectIssuesQuery(slug: MaybeRefOrGetter<string>, id: MaybeRefOrGetter<string>) {
  return useQuery({
    key: () => projectKeys.issues(toValue(slug), toValue(id)),
    query: () => $fetch<Issue[]>(`${api(toValue(slug))}/${encodeURIComponent(toValue(id))}/issues`)
  })
}

/**
 * Create, edit and delete. Changes refresh the projects pages and the shell, where issue
 * views read project names from; deleting also refreshes issues (it takes them out).
 */
export function useProjectMutations(slug: MaybeRefOrGetter<string>) {
  const queryCache = useQueryCache()
  const refresh = () => Promise.all([
    queryCache.invalidateQueries({ key: projectKeys.root(toValue(slug)) }),
    queryCache.invalidateQueries({ key: workspaceKeys.shell(toValue(slug)) })
  ])
  const url = (id: string) => `${api(toValue(slug))}/${encodeURIComponent(id)}`

  const create = useMutation({
    mutation: (input: CreateProjectInput) => $fetch<ProjectSummary>(api(toValue(slug)), { method: 'POST', body: input }),
    onSettled: refresh
  })

  const update = useMutation({
    mutation: ({ id, patch }: { id: string, patch: UpdateProjectInput }) => $fetch<ProjectSummary>(url(id), { method: 'PATCH', body: patch }),
    onSuccess: saved => queryCache.setQueryData(projectKeys.detail(toValue(slug), saved.id), saved),
    onSettled: refresh
  })

  const remove = useMutation({
    mutation: (id: string) => $fetch(url(id), { method: 'DELETE' }),
    onSettled: () => Promise.all([refresh(), queryCache.invalidateQueries({ key: issueKeys.workspace(toValue(slug)) })])
  })

  return { create, update, remove }
}

/**
 * Add, edit and delete a project's milestones. They live in the workspace shell, so that is
 * refreshed; deleting one also refreshes issues (it takes them out of it).
 */
export function useMilestoneMutations(slug: MaybeRefOrGetter<string>, projectId: MaybeRefOrGetter<string>) {
  const queryCache = useQueryCache()
  const refresh = () => queryCache.invalidateQueries({ key: workspaceKeys.shell(toValue(slug)) })
  const url = (milestoneId?: string) =>
    `${api(toValue(slug))}/${encodeURIComponent(toValue(projectId))}/milestones${milestoneId ? `/${encodeURIComponent(milestoneId)}` : ''}`

  const create = useMutation({
    mutation: (input: CreateMilestoneInput) => $fetch<Milestone>(url(), { method: 'POST', body: input }),
    onSettled: refresh
  })

  const update = useMutation({
    mutation: ({ id, patch }: { id: string, patch: UpdateMilestoneInput }) => $fetch<Milestone>(url(id), { method: 'PATCH', body: patch }),
    onSettled: refresh
  })

  const remove = useMutation({
    mutation: (id: string) => $fetch(url(id), { method: 'DELETE' }),
    onSettled: () => Promise.all([refresh(), queryCache.invalidateQueries({ key: issueKeys.workspace(toValue(slug)) })])
  })

  return { create, update, remove }
}

/** Add someone to a project or take them off; refreshes the projects pages. */
export function useProjectMemberMutations(slug: MaybeRefOrGetter<string>, projectId: MaybeRefOrGetter<string>) {
  const queryCache = useQueryCache()
  const refresh = () => queryCache.invalidateQueries({ key: projectKeys.root(toValue(slug)) })
  const url = (userId: string) => `${api(toValue(slug))}/${encodeURIComponent(toValue(projectId))}/members/${encodeURIComponent(userId)}`

  const add = useMutation({
    mutation: (userId: string) => $fetch(url(userId), { method: 'PUT' }),
    onSettled: refresh
  })

  const remove = useMutation({
    mutation: (userId: string) => $fetch(url(userId), { method: 'DELETE' }),
    onSettled: refresh
  })

  return { add, remove }
}

export function useProjectUpdatesQuery(slug: MaybeRefOrGetter<string>, id: MaybeRefOrGetter<string>) {
  return useQuery({
    key: () => projectKeys.updates(toValue(slug), toValue(id)),
    query: () => $fetch<ProjectUpdate[]>(`${api(toValue(slug))}/${encodeURIComponent(toValue(id))}/updates`)
  })
}

/**
 * Post, edit and delete a project's updates. Each refreshes the projects pages too,
 * since the latest update is the project's health.
 */
export function useProjectUpdateMutations(slug: MaybeRefOrGetter<string>, projectId: MaybeRefOrGetter<string>) {
  const queryCache = useQueryCache()
  const refresh = () => queryCache.invalidateQueries({ key: projectKeys.root(toValue(slug)) })
  const url = (updateId?: string) =>
    `${api(toValue(slug))}/${encodeURIComponent(toValue(projectId))}/updates${updateId ? `/${encodeURIComponent(updateId)}` : ''}`

  const post = useMutation({
    mutation: (input: ProjectUpdateInput) => $fetch<ProjectUpdate>(url(), { method: 'POST', body: input }),
    onSettled: refresh
  })

  const edit = useMutation({
    mutation: ({ id, patch }: { id: string, patch: EditProjectUpdateInput }) => $fetch<ProjectUpdate>(url(id), { method: 'PATCH', body: patch }),
    onSettled: refresh
  })

  const remove = useMutation({
    mutation: (id: string) => $fetch(url(id), { method: 'DELETE' }),
    onSettled: refresh
  })

  return { post, edit, remove }
}
