import { updateLabel } from '#layers/labels/server/usecases/labels'
import { updateLabelSchema } from '#layers/labels/shared/labels'

export default defineApiHandler(async (event) => {
  const userId = await requireUserId(event)
  const input = await readValidated(event, updateLabelSchema)
  return updateLabel(useLabelDeps(event), userId, getRouterParam(event, 'slug') ?? '', getRouterParam(event, 'labelId') ?? '', input)
})
