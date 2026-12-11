import type { MaybeRefOrGetter } from 'vue'
import type { CreateInviteInput, Invite } from '#layers/members/shared/invites'

export const inviteKeys = {
  list: (slug: string) => ['invites', slug] as const
}

const api = (slug: string) => `/api/workspaces/${encodeURIComponent(slug)}/invites`

/** The link someone opens to accept an invite. */
export const inviteLink = (token: string) => `${window.location.origin}/invite/${token}`

/** Pending invites of the workspace and the actions on them. */
export function useInvites(slug: MaybeRefOrGetter<string>) {
  const queryCache = useQueryCache()
  const refresh = () => queryCache.invalidateQueries({ key: inviteKeys.list(toValue(slug)) })

  const query = useQuery({
    key: () => inviteKeys.list(toValue(slug)),
    query: () => $fetch<Invite[]>(api(toValue(slug)))
  })

  const create = useMutation({
    mutation: (input: CreateInviteInput) => $fetch<{ invite: Invite, token: string }>(api(toValue(slug)), { method: 'POST', body: input }),
    onSettled: refresh
  })

  const revoke = useMutation({
    mutation: (inviteId: string) => $fetch(`${api(toValue(slug))}/${inviteId}`, { method: 'DELETE' }),
    onSettled: refresh
  })

  return { query, create, revoke }
}
