import { listDeletedIssues } from '#layers/issues/server/usecases/issues'

/** Deleted issues of the caller's teams, most recent first. */
export default defineApiHandler(async (event) => {
  const userId = await requireUserId(event)
  return listDeletedIssues(useIssueDeps(event), userId, getRouterParam(event, 'slug') ?? '')
})
