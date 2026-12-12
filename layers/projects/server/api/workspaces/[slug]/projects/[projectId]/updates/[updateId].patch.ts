import { editProjectUpdate } from '#layers/projects/server/usecases/projects'
import { editProjectUpdateSchema } from '#layers/projects/shared/projects'

export default defineApiHandler(async (event) => {
  const userId = await requireUserId(event)
  const input = await readValidated(event, editProjectUpdateSchema)
  return editProjectUpdate(useProjectDeps(event), userId, getRouterParam(event, 'slug') ?? '', getRouterParam(event, 'projectId') ?? '', getRouterParam(event, 'updateId') ?? '', input)
})
