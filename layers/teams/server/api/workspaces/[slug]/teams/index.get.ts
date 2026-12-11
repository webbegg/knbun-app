import { listTeams } from '#layers/teams/server/usecases/teams'

export default defineApiHandler(async (event) => {
  const userId = await requireUserId(event)
  return listTeams(useTeamDeps(), userId, getRouterParam(event, 'slug') ?? '')
})
