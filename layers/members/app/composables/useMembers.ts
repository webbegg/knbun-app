import type { MaybeRefOrGetter } from 'vue'
import type { MemberRole } from '#layers/workspace/shared/domain'
import { workspaceKeys } from '#layers/workspace/app/composables/useWorkspaceQueries'

export const memberKeys = {
  list: (slug: string) => ['members', slug] as const
}

/** Everyone in the workspace and the actions on them. Changes refresh the shell too (roles, assignees). */
export function useMembers(slug: MaybeRefOrGetter<string>) {
  const api = useApiClient()
  const queryCache = useQueryCache()
  const refresh = () => Promise.all([
    queryCache.invalidateQueries({ key: memberKeys.list(toValue(slug)) }),
    queryCache.invalidateQueries({ key: workspaceKeys.shell(toValue(slug)) })
  ])

  const query = useQuery({
    key: () => memberKeys.list(toValue(slug)),
    query: () => api.members.list({ params: { slug: toValue(slug) } })
  })

  const changeRole = useMutation({
    mutation: ({ userId, role }: { userId: string, role: MemberRole }) =>
      api.members.changeRole({ params: { slug: toValue(slug), userId }, payload: { role } }),
    onSettled: refresh
  })

  const remove = useMutation({
    mutation: (userId: string) => api.members.remove({ params: { slug: toValue(slug), userId } }),
    onSettled: refresh
  })

  return { query, changeRole, remove }
}
