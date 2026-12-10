import { commentInputSchema } from '#layers/issues/shared/detail'
import { updateComment } from '#layers/issues/server/usecases/issues'

export default defineApiHandler(async (event) => {
  const userId = await requireUserId(event)
  const input = await readValidated(event, commentInputSchema)
  return updateComment(
    useIssueDeps(event), userId,
    getRouterParam(event, 'slug') ?? '', getRouterParam(event, 'identifier') ?? '', getRouterParam(event, 'commentId') ?? '',
    input
  )
})
