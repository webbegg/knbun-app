import { listMembers } from '#layers/members/server/usecases/members'

export default defineApiHandler(async (event) => {
  const userId = await requireUserId(event)
  return listMembers(useMemberDeps(), userId, getRouterParam(event, 'slug') ?? '')
})
