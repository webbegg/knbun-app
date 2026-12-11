import { updateProject } from '#layers/projects/server/usecases/projects'
import { updateProjectSchema } from '#layers/projects/shared/projects'

export default defineApiHandler(async (event) => {
  const userId = await requireUserId(event)
  const input = await readValidated(event, updateProjectSchema)
  return updateProject(useProjectDeps(event), userId, getRouterParam(event, 'slug') ?? '', getRouterParam(event, 'projectId') ?? '', input)
})
