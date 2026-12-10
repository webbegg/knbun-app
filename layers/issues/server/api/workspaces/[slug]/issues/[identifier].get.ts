import { getIssue } from '#layers/issues/server/usecases/issues'

export default defineApiHandler(async (event) => {
  const userId = await requireUserId(event)
  return getIssue(useIssueDeps(), userId, getRouterParam(event, 'slug') ?? '', getRouterParam(event, 'identifier') ?? '')
})
