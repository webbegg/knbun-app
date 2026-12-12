import { listProjectIssues } from '#layers/issues/server/usecases/facades'

/** The project's issues from the caller's teams. */
export default defineApiHandler(async (event) => {
  const userId = await requireUserId(event)
  return listProjectIssues(useIssueDeps(event), userId, getRouterParam(event, 'slug') ?? '', getRouterParam(event, 'projectId') ?? '')
})
