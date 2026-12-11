import { listLabels } from '#layers/labels/server/usecases/labels'

export default defineApiHandler(async (event) => {
  const userId = await requireUserId(event)
  return listLabels(useLabelDeps(event), userId, getRouterParam(event, 'slug') ?? '')
})
