import type { MaybeRefOrGetter } from 'vue'
import type { CreateTeamInput, TeamSummary } from '#layers/teams/shared/teams'
import { workspaceKeys } from '#layers/workspace/app/composables/useWorkspaceQueries'

export const teamKeys = {
  list: (slug: string) => ['teams', slug] as const
}

const api = (slug: string) => `/api/workspaces/${encodeURIComponent(slug)}/teams`

/** Every team in the workspace and the actions on them. Changes refresh the shell too (sidebar teams). */
export function useTeams(slug: MaybeRefOrGetter<string>) {
  const queryCache = useQueryCache()
  const refresh = () => Promise.all([
    queryCache.invalidateQueries({ key: teamKeys.list(toValue(slug)) }),
    queryCache.invalidateQueries({ key: workspaceKeys.shell(toValue(slug)) })
  ])
  const memberUrl = (key: string, userId: string) => `${api(toValue(slug))}/${encodeURIComponent(key)}/members/${encodeURIComponent(userId)}`

  const query = useQuery({
    key: () => teamKeys.list(toValue(slug)),
    query: () => $fetch<TeamSummary[]>(api(toValue(slug)))
  })

  const create = useMutation({
    mutation: (input: CreateTeamInput) => $fetch<TeamSummary>(api(toValue(slug)), { method: 'POST', body: input }),
    onSettled: refresh
  })

  const rename = useMutation({
    mutation: ({ key, name }: { key: string, name: string }) =>
      $fetch<TeamSummary>(`${api(toValue(slug))}/${encodeURIComponent(key)}`, { method: 'PATCH', body: { name } }),
    onSettled: refresh
  })

  const addMember = useMutation({
    mutation: ({ key, userId }: { key: string, userId: string }) => $fetch(memberUrl(key, userId), { method: 'PUT' }),
    onSettled: refresh
  })

  const removeMember = useMutation({
    mutation: ({ key, userId }: { key: string, userId: string }) => $fetch(memberUrl(key, userId), { method: 'DELETE' }),
    onSettled: refresh
  })

  /** Archives (true) or unarchives (false) a team. */
  const setArchived = useMutation({
    mutation: ({ key, archived }: { key: string, archived: boolean }) =>
      $fetch<TeamSummary>(`${api(toValue(slug))}/${encodeURIComponent(key)}/archive`, { method: archived ? 'POST' : 'DELETE' }),
    onSettled: refresh
  })

  return { query, create, rename, addMember, removeMember, setArchived }
}
