import { renameTeam } from '#layers/teams/server/usecases/teams'
import { renameTeamSchema } from '#layers/teams/shared/teams'

export default defineApiHandler(async (event) => {
  const userId = await requireUserId(event)
  const input = await readValidated(event, renameTeamSchema)
  return renameTeam(useTeamDeps(event), userId, getRouterParam(event, 'slug') ?? '', getRouterParam(event, 'key') ?? '', input)
})
