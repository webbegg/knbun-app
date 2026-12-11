import { listInvites } from '#layers/members/server/usecases/invites'

export default defineApiHandler(async (event) => {
  const userId = await requireUserId(event)
  return listInvites(useInviteDeps(), userId, getRouterParam(event, 'slug') ?? '')
})
