import { addProjectMember } from '#layers/projects/server/usecases/projects'

export default defineApiHandler(async (event) => {
  const userId = await requireUserId(event)
  await addProjectMember(useProjectDeps(event), userId, getRouterParam(event, 'slug') ?? '', getRouterParam(event, 'projectId') ?? '', getRouterParam(event, 'userId') ?? '')
  setResponseStatus(event, 204)
  return null
})
