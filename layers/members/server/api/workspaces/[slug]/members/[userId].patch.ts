import { changeMemberRole } from '#layers/members/server/usecases/members'
import { updateMemberSchema } from '#layers/members/shared/members'

export default defineApiHandler(async (event) => {
  const userId = await requireUserId(event)
  const input = await readValidated(event, updateMemberSchema)
  return changeMemberRole(useMemberDeps(), userId, getRouterParam(event, 'slug') ?? '', getRouterParam(event, 'userId') ?? '', input)
})
