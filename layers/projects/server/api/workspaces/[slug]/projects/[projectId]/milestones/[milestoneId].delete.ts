import { deleteMilestone } from '#layers/projects/server/usecases/projects'

export default defineApiHandler(async (event) => {
  const userId = await requireUserId(event)
  await deleteMilestone(useProjectDeps(event), userId, getRouterParam(event, 'slug') ?? '', getRouterParam(event, 'projectId') ?? '', getRouterParam(event, 'milestoneId') ?? '')
  setResponseStatus(event, 204)
  return null
})
