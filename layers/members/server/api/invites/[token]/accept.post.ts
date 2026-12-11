import { acceptInvite } from '#layers/members/server/usecases/invites'

export default defineApiHandler(async (event) => {
  const userId = await requireUserId(event)
  return acceptInvite(useInviteDeps(), userId, getRouterParam(event, 'token') ?? '')
})
