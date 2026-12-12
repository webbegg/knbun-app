import { createLabel } from '#layers/labels/server/usecases/labels'
import { createLabelSchema } from '#layers/labels/shared/labels'

export default defineApiHandler(async (event) => {
  const userId = await requireUserId(event)
  const input = await readValidated(event, createLabelSchema)
  const label = await createLabel(useLabelDeps(event), userId, getRouterParam(event, 'slug') ?? '', input)
  setResponseStatus(event, 201)
  return label
})
