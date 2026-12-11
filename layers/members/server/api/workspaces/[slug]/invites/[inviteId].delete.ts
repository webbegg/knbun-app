import { revokeInvite } from '#layers/members/server/usecases/invites'

export default defineApiHandler(async (event) => {
  const userId = await requireUserId(event)
  await revokeInvite(useInviteDeps(), userId, getRouterParam(event, 'slug') ?? '', getRouterParam(event, 'inviteId') ?? '')
  setResponseStatus(event, 204)
  return null
})
