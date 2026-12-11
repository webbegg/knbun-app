import { createInviteSchema } from '#layers/members/shared/invites'
import { createInvite } from '#layers/members/server/usecases/invites'

export default defineApiHandler(async (event) => {
  const userId = await requireUserId(event)
  const input = await readValidated(event, createInviteSchema)
  setResponseStatus(event, 201)
  return createInvite(useInviteDeps(), userId, getRouterParam(event, 'slug') ?? '', input)
})
