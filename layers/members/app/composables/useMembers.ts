import type { MaybeRefOrGetter } from 'vue'
import type { MemberRole } from '#layers/workspace/shared/domain'
import type { WorkspaceMember } from '#layers/members/shared/members'
import { workspaceKeys } from '#layers/workspace/app/composables/useWorkspaceQueries'

export const memberKeys = {
  list: (slug: string) => ['members', slug] as const
}

const api = (slug: string) => `/api/workspaces/${encodeURIComponent(slug)}/members`

/** Everyone in the workspace and the actions on them. Changes refresh the shell too (roles, assignees). */
export function useMembers(slug: MaybeRefOrGetter<string>) {
  const queryCache = useQueryCache()
  const refresh = () => Promise.all([
    queryCache.invalidateQueries({ key: memberKeys.list(toValue(slug)) }),
    queryCache.invalidateQueries({ key: workspaceKeys.shell(toValue(slug)) })
  ])

  const query = useQuery({
    key: () => memberKeys.list(toValue(slug)),
    query: () => $fetch<WorkspaceMember[]>(api(toValue(slug)))
  })

  const changeRole = useMutation({
    mutation: ({ userId, role }: { userId: string, role: MemberRole }) =>
      $fetch<WorkspaceMember>(`${api(toValue(slug))}/${encodeURIComponent(userId)}`, { method: 'PATCH', body: { role } }),
    onSettled: refresh
  })

  const remove = useMutation({
    mutation: (userId: string) => $fetch(`${api(toValue(slug))}/${encodeURIComponent(userId)}`, { method: 'DELETE' }),
    onSettled: refresh
  })

  return { query, changeRole, remove }
}
