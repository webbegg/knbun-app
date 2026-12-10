import { updateIssueSchema } from '#layers/issues/shared/domain'
import { updateIssue } from '#layers/issues/server/usecases/issues'

export default defineApiHandler(async (event) => {
  const userId = await requireUserId(event)
  const patch = await readValidated(event, updateIssueSchema)
  return updateIssue(useIssueDeps(event), userId, getRouterParam(event, 'slug') ?? '', getRouterParam(event, 'identifier') ?? '', patch)
})
