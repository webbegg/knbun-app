import type { MaybeRefOrGetter } from 'vue'
import type { CreateWorkspaceInput } from '#layers/workspace/shared/domain'
import type { Team, Workspace, WorkspaceShell } from '#layers/workspace/shared/types'

export const workspaceKeys = {
  root: ['workspaces'] as const,
  list: () => [...workspaceKeys.root, 'list'] as const,
  shell: (slug: string) => [...workspaceKeys.root, 'shell', slug] as const
}

export function useWorkspacesQuery() {
  return useQuery({
    key: workspaceKeys.list(),
    query: () => $fetch<Workspace[]>('/api/workspaces')
  })
}

export function useWorkspaceShellQuery(slug: MaybeRefOrGetter<string>) {
  return useQuery({
    key: () => workspaceKeys.shell(toValue(slug)),
    query: () => $fetch<WorkspaceShell>(`/api/workspaces/${encodeURIComponent(toValue(slug))}`)
  })
}

export function useCreateWorkspaceMutation() {
  const queryCache = useQueryCache()
  return useMutation({
    mutation: (input: CreateWorkspaceInput) =>
      $fetch<{ workspace: Workspace, team: Team }>('/api/workspaces', { method: 'POST', body: input }),
    onSettled: () => queryCache.invalidateQueries({ key: workspaceKeys.root })
  })
}

const LAST_WORKSPACE_KEY = 'knbun:last-workspace'

/** Remembers the workspace the user last opened, so "/" can return to it. */
export const lastWorkspace = {
  get: (): string | null => localStorage.getItem(LAST_WORKSPACE_KEY),
  set: (slug: string) => localStorage.setItem(LAST_WORKSPACE_KEY, slug)
}
