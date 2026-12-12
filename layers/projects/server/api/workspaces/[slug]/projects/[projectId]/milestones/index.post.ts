import { createMilestone } from '#layers/projects/server/usecases/projects'
import { createMilestoneSchema } from '#layers/projects/shared/projects'

export default defineApiHandler(async (event) => {
  const userId = await requireUserId(event)
  const input = await readValidated(event, createMilestoneSchema)
  setResponseStatus(event, 201)
  return createMilestone(useProjectDeps(event), userId, getRouterParam(event, 'slug') ?? '', getRouterParam(event, 'projectId') ?? '', input)
})
