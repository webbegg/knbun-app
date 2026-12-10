import { commentInputSchema } from '#layers/issues/shared/detail'
import { addComment } from '#layers/issues/server/usecases/issues'

export default defineApiHandler(async (event) => {
  const userId = await requireUserId(event)
  const input = await readValidated(event, commentInputSchema)
  const comment = await addComment(useIssueDeps(event), userId, getRouterParam(event, 'slug') ?? '', getRouterParam(event, 'identifier') ?? '', input)
  setResponseStatus(event, 201)
  return comment
})
