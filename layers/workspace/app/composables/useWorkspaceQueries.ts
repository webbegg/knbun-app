import type { MaybeRefOrGetter } from 'vue'
import type { CreateWorkspaceInput, MemberRole } from '#layers/workspace/shared/domain'
import type { WorkspaceShell } from '#layers/workspace/shared/types'

export const workspaceKeys = {
  root: ['workspaces'] as const,
  list: () => [...workspaceKeys.root, 'list'] as const,
  shell: (slug: string) => [...workspaceKeys.root, 'shell', slug] as const
}

export function useWorkspacesQuery() {
  return useQuery({
    key: workspaceKeys.list(),
    query: () => useApiClient().workspaces.list()
  })
}

export function useWorkspaceShellQuery(slug: MaybeRefOrGetter<string>) {
  return useQuery({
    key: () => workspaceKeys.shell(toValue(slug)),
    query: () => useApiClient().workspaces.shell({ params: { slug: toValue(slug) } })
  })
}

/**
 * The signed-in user's role in a workspace, read from the cached shell (undefined until
 * it loads). For code outside components, like palette plugins hiding what a role can't do.
 */
export function useCachedRole() {
  const queryCache = useQueryCache()
  return (slug: string): MemberRole | undefined =>
    queryCache.getQueryData<WorkspaceShell>(workspaceKeys.shell(slug))?.role
}

export function useCreateWorkspaceMutation() {
  const queryCache = useQueryCache()
  return useMutation({
    mutation: (input: CreateWorkspaceInput) => useApiClient().workspaces.create({ payload: input }),
    onSettled: () => queryCache.invalidateQueries({ key: workspaceKeys.root })
  })
}

const LAST_WORKSPACE_KEY = 'knbun:last-workspace'

/** Remembers the workspace the user last opened, so "/" can return to it. */
export const lastWorkspace = {
  get: (): string | null => localStorage.getItem(LAST_WORKSPACE_KEY),
  set: (slug: string) => localStorage.setItem(LAST_WORKSPACE_KEY, slug)
}
