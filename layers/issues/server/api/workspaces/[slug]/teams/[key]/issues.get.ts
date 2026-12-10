import { listTeamIssues } from '#layers/issues/server/usecases/issues'

export default defineApiHandler(async (event) => {
  const userId = await requireUserId(event)
  return listTeamIssues(useIssueDeps(event), userId, getRouterParam(event, 'slug') ?? '', getRouterParam(event, 'key') ?? '')
})
