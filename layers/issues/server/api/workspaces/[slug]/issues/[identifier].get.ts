import { getIssue } from '#layers/issues/server/usecases/issues'

export default defineApiHandler(async (event) => {
  const userId = await requireUserId(event)
  return getIssue(useIssueDeps(event), userId, getRouterParam(event, 'slug') ?? '', getRouterParam(event, 'identifier') ?? '')
})
