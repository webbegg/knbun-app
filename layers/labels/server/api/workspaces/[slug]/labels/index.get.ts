import { listLabels } from '#layers/labels/server/usecases/labels'

export default defineApiHandler(async (event) => {
  const userId = await requireUserId(event)
  return listLabels(useLabelDeps(), userId, getRouterParam(event, 'slug') ?? '')
})
