import type { MaybeRefOrGetter } from 'vue'
import type { UpdateAgentSettingsInput } from '#layers/agents/shared/agent-settings'

export const agentSettingsKeys = {
  detail: (slug: string) => ['agent-settings', slug] as const
}

/** How the workspace runs knbun's own agent (M3 S7): owners and admins read, owners change and test. */
export function useAgentSettings(slug: MaybeRefOrGetter<string>, enabled: MaybeRefOrGetter<boolean> = true) {
  const api = useApiClient()
  const queryCache = useQueryCache()
  const params = () => ({ slug: toValue(slug) })
  const refresh = () => queryCache.invalidateQueries({ key: agentSettingsKeys.detail(toValue(slug)) })

  const query = useQuery({
    key: () => agentSettingsKeys.detail(toValue(slug)),
    enabled: () => toValue(enabled) && toValue(slug) !== '',
    query: () => api.agentSettings.get({ params: params() })
  })
  const save = useMutation({
    mutation: (input: UpdateAgentSettingsInput) => api.agentSettings.update({ params: params(), payload: input }),
    onSettled: refresh
  })
  const removeKey = useMutation({
    mutation: () => api.agentSettings.deleteApiKey({ params: params() }),
    onSettled: refresh
  })
  const test = useMutation({
    mutation: () => api.agentSettings.test({ params: params() })
  })
  return { query, save, removeKey, test }
}
