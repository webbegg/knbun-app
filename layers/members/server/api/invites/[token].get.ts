import { previewInvite } from '#layers/members/server/usecases/invites'

// The link is the secret, so its preview is never cached anywhere.
export default defineApiHandler(async (event) => {
  const userId = await requireUserId(event)
  setResponseHeader(event, 'cache-control', 'no-store')
  return previewInvite(useInviteDeps(), userId, getRouterParam(event, 'token') ?? '')
})
