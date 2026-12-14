import type { MaybeRefOrGetter } from 'vue'
import type { CreatedSession, CreateSessionInput } from '#layers/agents/shared/sessions'

export const sessionKeys = {
  /** Everything sessions; live `sessions` changes and workspace changes refresh it. */
  root: (slug: string) => ['sessions', slug] as const,
  /** `projectId`: one project's, or all the viewer can see. */
  list: (slug: string, projectId: string | undefined) => [...sessionKeys.root(slug), 'list', projectId ?? 'all'] as const,
  detail: (slug: string, id: string) => [...sessionKeys.root(slug), 'detail', id] as const
}

/** The sessions the viewer can see, newest activity first; one project's when `projectId` is given. */
export function useSessionsQuery(slug: MaybeRefOrGetter<string>, projectId: MaybeRefOrGetter<string | undefined> = undefined) {
  const api = useApiClient()
  return useQuery({
    key: () => sessionKeys.list(toValue(slug), toValue(projectId)),
    enabled: () => toValue(slug) !== '',
    query: () => {
      const project = toValue(projectId)
      return api.sessions.list({ params: { slug: toValue(slug) }, query: project === undefined ? {} : { projectId: project } })
    }
  })
}

/** One session with its activities and artifacts; off while `id` is null. */
export function useSessionQuery(slug: MaybeRefOrGetter<string>, id: MaybeRefOrGetter<string | null>) {
  const api = useApiClient()
  return useQuery({
    key: () => sessionKeys.detail(toValue(slug), toValue(id) ?? ''),
    enabled: () => toValue(id) !== null,
    query: () => api.sessions.get({ params: { slug: toValue(slug), sessionId: toValue(id)! } })
  })
}

/** Opening and revoking sessions (owners and admins). Both refresh every session query. */
export function useSessionActions(slug: MaybeRefOrGetter<string>) {
  const api = useApiClient()
  const queryCache = useQueryCache()
  const refresh = () => queryCache.invalidateQueries({ key: sessionKeys.root(toValue(slug)) })

  const open = useMutation({
    // An external session always answers with its token (only server sessions have none).
    mutation: async (input: CreateSessionInput) => await api.sessions.create({ params: { slug: toValue(slug) }, payload: input }) as CreatedSession,
    onSettled: refresh
  })
  const revoke = useMutation({
    mutation: (sessionId: string) => api.sessions.revoke({ params: { slug: toValue(slug), sessionId } }),
    onSettled: refresh
  })
  return { open, revoke }
}
