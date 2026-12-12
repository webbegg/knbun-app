import { updateMilestone } from '#layers/projects/server/usecases/projects'
import { updateMilestoneSchema } from '#layers/projects/shared/projects'

export default defineApiHandler(async (event) => {
  const userId = await requireUserId(event)
  const input = await readValidated(event, updateMilestoneSchema)
  return updateMilestone(useProjectDeps(event), userId, getRouterParam(event, 'slug') ?? '', getRouterParam(event, 'projectId') ?? '', getRouterParam(event, 'milestoneId') ?? '', input)
})
