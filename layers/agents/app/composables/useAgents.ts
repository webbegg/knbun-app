import type { MaybeRefOrGetter } from 'vue'
import type { Agent, CreateAgentInput, CreatedToken } from '#layers/agents/shared/agents'
import { workspaceKeys } from '#layers/workspace/app/composables/useWorkspaceQueries'

export const agentKeys = {
  list: (slug: string) => ['agents', slug] as const
}

const api = (slug: string) => `/api/workspaces/${encodeURIComponent(slug)}/agents`

/** The workspace's agents and the actions on them. Every change refetches the list and the shell (agents are members). */
export function useAgents(slug: MaybeRefOrGetter<string>) {
  const queryCache = useQueryCache()
  const refresh = () => Promise.all([
    queryCache.invalidateQueries({ key: agentKeys.list(toValue(slug)) }),
    queryCache.invalidateQueries({ key: workspaceKeys.shell(toValue(slug)) })
  ])

  const query = useQuery({
    key: () => agentKeys.list(toValue(slug)),
    query: () => $fetch<Agent[]>(api(toValue(slug)))
  })

  const create = useMutation({
    mutation: (input: CreateAgentInput) => $fetch<{ agent: Agent, token: string }>(api(toValue(slug)), { method: 'POST', body: input }),
    onSettled: refresh
  })

  const createToken = useMutation({
    mutation: ({ agentId, name }: { agentId: string, name: string }) =>
      $fetch<CreatedToken>(`${api(toValue(slug))}/${agentId}/tokens`, { method: 'POST', body: { name } }),
    onSettled: refresh
  })

  const revokeToken = useMutation({
    mutation: ({ agentId, tokenId }: { agentId: string, tokenId: string }) =>
      $fetch(`${api(toValue(slug))}/${agentId}/tokens/${tokenId}`, { method: 'DELETE' }),
    onSettled: refresh
  })

  const remove = useMutation({
    mutation: (agentId: string) => $fetch(`${api(toValue(slug))}/${agentId}`, { method: 'DELETE' }),
    onSettled: refresh
  })

  return { query, create, createToken, revokeToken, remove }
}
