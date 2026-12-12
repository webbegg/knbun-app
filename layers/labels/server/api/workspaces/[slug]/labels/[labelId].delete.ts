import { deleteLabel } from '#layers/labels/server/usecases/labels'

export default defineApiHandler(async (event) => {
  const userId = await requireUserId(event)
  await deleteLabel(useLabelDeps(event), userId, getRouterParam(event, 'slug') ?? '', getRouterParam(event, 'labelId') ?? '')
  setResponseStatus(event, 204)
  return null
})
