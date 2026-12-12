import { removeTeamMember } from '#layers/teams/server/usecases/teams'

export default defineApiHandler(async (event) => {
  const userId = await requireUserId(event)
  await removeTeamMember(useTeamDeps(event), userId, getRouterParam(event, 'slug') ?? '', getRouterParam(event, 'key') ?? '', getRouterParam(event, 'userId') ?? '')
  setResponseStatus(event, 204)
  return null
})
