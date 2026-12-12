import { postProjectUpdate } from '#layers/projects/server/usecases/projects'
import { projectUpdateSchema } from '#layers/projects/shared/projects'

export default defineApiHandler(async (event) => {
  const userId = await requireUserId(event)
  const input = await readValidated(event, projectUpdateSchema)
  setResponseStatus(event, 201)
  return postProjectUpdate(useProjectDeps(event), userId, getRouterParam(event, 'slug') ?? '', getRouterParam(event, 'projectId') ?? '', input)
})
