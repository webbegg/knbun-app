import { restoreIssue } from '#layers/issues/server/usecases/issues'

export default defineApiHandler(async (event) => {
  const userId = await requireUserId(event)
  return restoreIssue(useIssueDeps(event), userId, getRouterParam(event, 'slug') ?? '', getRouterParam(event, 'identifier') ?? '')
})
