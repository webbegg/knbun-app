import type { MaybeRefOrGetter } from 'vue'
import type { CreateBoardInput } from '#layers/boards/shared/domain'

export const boardKeys = {
  /** Everything boards; live boards changes and workspace changes refresh it. */
  root: (slug: string) => ['boards', slug] as const,
  /** `projectId`: a project's id, `none` for workspace-level ones, or all. */
  list: (slug: string, projectId: string | undefined) => [...boardKeys.root(slug), 'list', projectId ?? 'all'] as const
}

/** The top-level boards: one project's (`projectId`), workspace-level ones (`none`), or all. */
export function useBoardsQuery(slug: MaybeRefOrGetter<string>, projectId: MaybeRefOrGetter<string | undefined> = undefined) {
  const api = useApiClient()
  return useQuery({
    key: () => boardKeys.list(toValue(slug), toValue(projectId)),
    query: () => {
      const project = toValue(projectId)
      return api.boards.list({ params: { slug: toValue(slug) }, query: project === undefined ? {} : { projectId: project } })
    }
  })
}

/** Creating a top-level board refreshes every boards list. */
export function useBoardMutations(slug: MaybeRefOrGetter<string>) {
  const api = useApiClient()
  const queryCache = useQueryCache()
  const create = useMutation({
    mutation: (input: CreateBoardInput) => api.boards.create({ params: { slug: toValue(slug) }, payload: input }),
    onSettled: () => queryCache.invalidateQueries({ key: boardKeys.root(toValue(slug)) })
  })
  return { create }
}
