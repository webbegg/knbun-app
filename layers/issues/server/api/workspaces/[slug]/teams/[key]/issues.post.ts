import { createIssueSchema } from '#layers/issues/shared/domain'
import { createIssue } from '#layers/issues/server/usecases/issues'

export default defineApiHandler(async (event) => {
  const userId = await requireUserId(event)
  const input = await readValidated(event, createIssueSchema)
  setResponseStatus(event, 201)
  return createIssue(useIssueDeps(event), userId, getRouterParam(event, 'slug') ?? '', getRouterParam(event, 'key') ?? '', input)
})
