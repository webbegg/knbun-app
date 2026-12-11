import { listProjects } from '#layers/projects/server/usecases/projects'

export default defineApiHandler(async (event) => {
  const userId = await requireUserId(event)
  return listProjects(useProjectDeps(), userId, getRouterParam(event, 'slug') ?? '')
})
