import type { MaybeRefOrGetter } from 'vue'
import type { CreateMilestoneInput, CreateProjectInput, EditProjectUpdateInput, ProjectUpdateInput, UpdateMilestoneInput, UpdateProjectInput } from '#layers/projects/shared/projects'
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

/** The params naming one project. */
const project = (slug: MaybeRefOrGetter<string>, projectId: MaybeRefOrGetter<string>) => ({ slug: toValue(slug), projectId: toValue(projectId) })

export function useProjectsQuery(slug: MaybeRefOrGetter<string>) {
  const api = useApiClient()
  return useQuery({
    key: () => projectKeys.list(toValue(slug)),
    query: () => api.projects.list({ params: { slug: toValue(slug) } })
  })
}

export function useProjectQuery(slug: MaybeRefOrGetter<string>, id: MaybeRefOrGetter<string>) {
  const api = useApiClient()
  return useQuery({
    key: () => projectKeys.detail(toValue(slug), toValue(id)),
    query: () => api.projects.get({ params: project(slug, id) })
  })
}

/** The project's issues from the teams you are in. */
export function useProjectIssuesQuery(slug: MaybeRefOrGetter<string>, id: MaybeRefOrGetter<string>) {
  const api = useApiClient()
  return useQuery({
    key: () => projectKeys.issues(toValue(slug), toValue(id)),
    query: () => api.projects.issues({ params: project(slug, id) })
  })
}

/**
 * Create, edit and delete. Changes refresh the projects pages and the shell, where issue
 * views read project names from; deleting also refreshes issues (it takes them out).
 */
export function useProjectMutations(slug: MaybeRefOrGetter<string>) {
  const api = useApiClient()
  const queryCache = useQueryCache()
  const refresh = () => Promise.all([
    queryCache.invalidateQueries({ key: projectKeys.root(toValue(slug)) }),
    queryCache.invalidateQueries({ key: workspaceKeys.shell(toValue(slug)) })
  ])

  const create = useMutation({
    mutation: (input: CreateProjectInput) => api.projects.create({ params: { slug: toValue(slug) }, payload: input }),
    onSettled: refresh
  })

  const update = useMutation({
    mutation: ({ id, patch }: { id: string, patch: UpdateProjectInput }) => api.projects.update({ params: project(slug, id), payload: patch }),
    onSuccess: saved => queryCache.setQueryData(projectKeys.detail(toValue(slug), saved.id), saved),
    onSettled: refresh
  })

  const remove = useMutation({
    mutation: (id: string) => api.projects.delete({ params: project(slug, id) }),
    onSettled: () => Promise.all([refresh(), queryCache.invalidateQueries({ key: issueKeys.workspace(toValue(slug)) })])
  })

  return { create, update, remove }
}

/**
 * Add, edit and delete a project's milestones. They live in the workspace shell, so that is
 * refreshed; deleting one also refreshes issues (it takes them out of it).
 */
export function useMilestoneMutations(slug: MaybeRefOrGetter<string>, projectId: MaybeRefOrGetter<string>) {
  const api = useApiClient()
  const queryCache = useQueryCache()
  const refresh = () => queryCache.invalidateQueries({ key: workspaceKeys.shell(toValue(slug)) })
  const milestone = (milestoneId: string) => ({ ...project(slug, projectId), milestoneId })

  const create = useMutation({
    mutation: (input: CreateMilestoneInput) => api.projects.createMilestone({ params: project(slug, projectId), payload: input }),
    onSettled: refresh
  })

  const update = useMutation({
    mutation: ({ id, patch }: { id: string, patch: UpdateMilestoneInput }) => api.projects.updateMilestone({ params: milestone(id), payload: patch }),
    onSettled: refresh
  })

  const remove = useMutation({
    mutation: (id: string) => api.projects.deleteMilestone({ params: milestone(id) }),
    onSettled: () => Promise.all([refresh(), queryCache.invalidateQueries({ key: issueKeys.workspace(toValue(slug)) })])
  })

  return { create, update, remove }
}

/** Add someone to a project or take them off; refreshes the projects pages. */
export function useProjectMemberMutations(slug: MaybeRefOrGetter<string>, projectId: MaybeRefOrGetter<string>) {
  const api = useApiClient()
  const queryCache = useQueryCache()
  const refresh = () => queryCache.invalidateQueries({ key: projectKeys.root(toValue(slug)) })

  const add = useMutation({
    mutation: (userId: string) => api.projects.addMember({ params: { ...project(slug, projectId), userId } }),
    onSettled: refresh
  })

  const remove = useMutation({
    mutation: (userId: string) => api.projects.removeMember({ params: { ...project(slug, projectId), userId } }),
    onSettled: refresh
  })

  return { add, remove }
}

export function useProjectUpdatesQuery(slug: MaybeRefOrGetter<string>, id: MaybeRefOrGetter<string>) {
  const api = useApiClient()
  return useQuery({
    key: () => projectKeys.updates(toValue(slug), toValue(id)),
    query: () => api.projects.listUpdates({ params: project(slug, id) })
  })
}

/**
 * Post, edit and delete a project's updates. Each refreshes the projects pages too,
 * since the latest update is the project's health.
 */
export function useProjectUpdateMutations(slug: MaybeRefOrGetter<string>, projectId: MaybeRefOrGetter<string>) {
  const api = useApiClient()
  const queryCache = useQueryCache()
  const refresh = () => queryCache.invalidateQueries({ key: projectKeys.root(toValue(slug)) })
  const update = (updateId: string) => ({ ...project(slug, projectId), updateId })

  const post = useMutation({
    mutation: (input: ProjectUpdateInput) => api.projects.postUpdate({ params: project(slug, projectId), payload: input }),
    onSettled: refresh
  })

  const edit = useMutation({
    mutation: ({ id, patch }: { id: string, patch: EditProjectUpdateInput }) => api.projects.editUpdate({ params: update(id), payload: patch }),
    onSettled: refresh
  })

  const remove = useMutation({
    mutation: (id: string) => api.projects.deleteUpdate({ params: update(id) }),
    onSettled: refresh
  })

  return { post, edit, remove }
}
