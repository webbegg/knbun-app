import { listProjectUpdates } from '#layers/projects/server/usecases/projects'

/** The project's updates, newest first. */
export default defineApiHandler(async (event) => {
  const userId = await requireUserId(event)
  return listProjectUpdates(useProjectDeps(event), userId, getRouterParam(event, 'slug') ?? '', getRouterParam(event, 'projectId') ?? '')
})
