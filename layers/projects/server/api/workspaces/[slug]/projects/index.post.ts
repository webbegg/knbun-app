import { createProject } from '#layers/projects/server/usecases/projects'
import { createProjectSchema } from '#layers/projects/shared/projects'

export default defineApiHandler(async (event) => {
  const userId = await requireUserId(event)
  const input = await readValidated(event, createProjectSchema)
  const project = await createProject(useProjectDeps(event), userId, getRouterParam(event, 'slug') ?? '', input)
  setResponseStatus(event, 201)
  return project
})
