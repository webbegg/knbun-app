import { deleteProjectUpdate } from '#layers/projects/server/usecases/projects'

export default defineApiHandler(async (event) => {
  const userId = await requireUserId(event)
  await deleteProjectUpdate(useProjectDeps(event), userId, getRouterParam(event, 'slug') ?? '', getRouterParam(event, 'projectId') ?? '', getRouterParam(event, 'updateId') ?? '')
  setResponseStatus(event, 204)
  return null
})
