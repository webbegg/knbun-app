import { unarchiveTeam } from '#layers/teams/server/usecases/teams'

export default defineApiHandler(async (event) => {
  const userId = await requireUserId(event)
  return unarchiveTeam(useTeamDeps(event), userId, getRouterParam(event, 'slug') ?? '', getRouterParam(event, 'key') ?? '')
})
