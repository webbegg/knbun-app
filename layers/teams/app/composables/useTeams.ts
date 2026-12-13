import type { MaybeRefOrGetter } from 'vue'
import type { CreateTeamInput } from '#layers/teams/shared/teams'
import { workspaceKeys } from '#layers/workspace/app/composables/useWorkspaceQueries'

export const teamKeys = {
  list: (slug: string) => ['teams', slug] as const
}

/** Every team in the workspace and the actions on them. Changes refresh the shell too (sidebar teams). */
export function useTeams(slug: MaybeRefOrGetter<string>) {
  const api = useApiClient()
  const queryCache = useQueryCache()
  const refresh = () => Promise.all([
    queryCache.invalidateQueries({ key: teamKeys.list(toValue(slug)) }),
    queryCache.invalidateQueries({ key: workspaceKeys.shell(toValue(slug)) })
  ])
  const team = (key: string) => ({ slug: toValue(slug), key })

  const query = useQuery({
    key: () => teamKeys.list(toValue(slug)),
    query: () => api.teams.list({ params: { slug: toValue(slug) } })
  })

  const create = useMutation({
    mutation: (input: CreateTeamInput) => api.teams.create({ params: { slug: toValue(slug) }, payload: input }),
    onSettled: refresh
  })

  const rename = useMutation({
    mutation: ({ key, name }: { key: string, name: string }) => api.teams.rename({ params: team(key), payload: { name } }),
    onSettled: refresh
  })

  const addMember = useMutation({
    mutation: ({ key, userId }: { key: string, userId: string }) => api.teams.addMember({ params: { ...team(key), userId } }),
    onSettled: refresh
  })

  const removeMember = useMutation({
    mutation: ({ key, userId }: { key: string, userId: string }) => api.teams.removeMember({ params: { ...team(key), userId } }),
    onSettled: refresh
  })

  /** Archives (true) or unarchives (false) a team. */
  const setArchived = useMutation({
    mutation: ({ key, archived }: { key: string, archived: boolean }) =>
      archived ? api.teams.archive({ params: team(key) }) : api.teams.unarchive({ params: team(key) }),
    onSettled: refresh
  })

  return { query, create, rename, addMember, removeMember, setArchived }
}
