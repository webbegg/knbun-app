import type { MaybeRefOrGetter } from 'vue'
import type { CreateAgentInput } from '#layers/agents/shared/agents'
import { workspaceKeys } from '#layers/workspace/app/composables/useWorkspaceQueries'

export const agentKeys = {
  list: (slug: string) => ['agents', slug] as const
}

/** The workspace's agents and the actions on them. Every change refetches the list and the shell (agents are members). */
export function useAgents(slug: MaybeRefOrGetter<string>) {
  const api = useApiClient()
  const queryCache = useQueryCache()
  const refresh = () => Promise.all([
    queryCache.invalidateQueries({ key: agentKeys.list(toValue(slug)) }),
    queryCache.invalidateQueries({ key: workspaceKeys.shell(toValue(slug)) })
  ])
  const workspace = () => ({ slug: toValue(slug) })

  const query = useQuery({
    key: () => agentKeys.list(toValue(slug)),
    query: () => api.agents.list({ params: workspace() })
  })

  const create = useMutation({
    mutation: (input: CreateAgentInput) => api.agents.create({ params: workspace(), payload: input }),
    onSettled: refresh
  })

  const createToken = useMutation({
    mutation: ({ agentId, name }: { agentId: string, name: string }) =>
      api.agents.createToken({ params: { ...workspace(), agentId }, payload: { name } }),
    onSettled: refresh
  })

  const revokeToken = useMutation({
    mutation: ({ agentId, tokenId }: { agentId: string, tokenId: string }) =>
      api.agents.revokeToken({ params: { ...workspace(), agentId, tokenId } }),
    onSettled: refresh
  })

  const remove = useMutation({
    mutation: (agentId: string) => api.agents.remove({ params: { ...workspace(), agentId } }),
    onSettled: refresh
  })

  return { query, create, createToken, revokeToken, remove }
}
