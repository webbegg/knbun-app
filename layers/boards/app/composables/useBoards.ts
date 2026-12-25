import type { MaybeRefOrGetter } from 'vue'
import type { CreateBoardInput } from '#layers/boards/shared/domain'

export const boardKeys = {
  /** Everything boards; live boards changes and workspace changes refresh it. */
  root: (slug: string) => ['boards', slug] as const,
  /** `projectId`: a project's id, `none` for workspace-level ones, or all. */
  lists: (slug: string) => [...boardKeys.root(slug), 'list'] as const,
  list: (slug: string, projectId: string | undefined) => [...boardKeys.lists(slug), projectId ?? 'all'] as const,
  /** An open board's view; invalidating it reloads the board's sync (kept by `useBoard`). */
  view: (slug: string, boardId: string) => [...boardKeys.root(slug), 'view', boardId] as const,
  /** Resolved ref targets (phase 2 D12): issue, docs and ideas changes refetch them all. */
  refsAll: (slug: string) => [...boardKeys.root(slug), 'refs'] as const,
  refs: (slug: string, targets: string) => [...boardKeys.refsAll(slug), targets] as const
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
