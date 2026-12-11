import { getProject } from '#layers/projects/server/usecases/projects'

export default defineApiHandler(async (event) => {
  const userId = await requireUserId(event)
  return getProject(useProjectDeps(), userId, getRouterParam(event, 'slug') ?? '', getRouterParam(event, 'projectId') ?? '')
})
