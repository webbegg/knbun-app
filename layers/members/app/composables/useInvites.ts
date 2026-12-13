import type { MaybeRefOrGetter } from 'vue'
import type { CreateInviteInput } from '#layers/members/shared/invites'

export const inviteKeys = {
  list: (slug: string) => ['invites', slug] as const
}

/** The link someone opens to accept an invite. */
export const inviteLink = (token: string) => `${window.location.origin}/invite/${token}`

/** Pending invites of the workspace and the actions on them. */
export function useInvites(slug: MaybeRefOrGetter<string>) {
  const api = useApiClient()
  const queryCache = useQueryCache()
  const refresh = () => queryCache.invalidateQueries({ key: inviteKeys.list(toValue(slug)) })

  const query = useQuery({
    key: () => inviteKeys.list(toValue(slug)),
    query: () => api.members.listInvites({ params: { slug: toValue(slug) } })
  })

  const create = useMutation({
    mutation: (input: CreateInviteInput) => api.members.createInvite({ params: { slug: toValue(slug) }, payload: input }),
    onSettled: refresh
  })

  const revoke = useMutation({
    mutation: (inviteId: string) => api.members.revokeInvite({ params: { slug: toValue(slug), inviteId } }),
    onSettled: refresh
  })

  return { query, create, revoke }
}
