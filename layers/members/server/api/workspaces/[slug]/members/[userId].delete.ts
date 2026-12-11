import { removeMember } from '#layers/members/server/usecases/members'

export default defineApiHandler(async (event) => {
  const userId = await requireUserId(event)
  await removeMember(useMemberDeps(), userId, getRouterParam(event, 'slug') ?? '', getRouterParam(event, 'userId') ?? '')
  setResponseStatus(event, 204)
  return null
})
