import { deleteComment } from '#layers/issues/server/usecases/issues'

export default defineApiHandler(async (event) => {
  const userId = await requireUserId(event)
  await deleteComment(
    useIssueDeps(event), userId,
    getRouterParam(event, 'slug') ?? '', getRouterParam(event, 'identifier') ?? '', getRouterParam(event, 'commentId') ?? ''
  )
  setResponseStatus(event, 204)
  return null
})
