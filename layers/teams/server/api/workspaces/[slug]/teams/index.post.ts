import { createTeam } from '#layers/teams/server/usecases/teams'
import { createTeamSchema } from '#layers/teams/shared/teams'

export default defineApiHandler(async (event) => {
  const userId = await requireUserId(event)
  const input = await readValidated(event, createTeamSchema)
  const team = await createTeam(useTeamDeps(event), userId, getRouterParam(event, 'slug') ?? '', input)
  setResponseStatus(event, 201)
  return team
})
