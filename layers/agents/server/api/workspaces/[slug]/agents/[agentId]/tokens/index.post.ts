import { createTokenSchema } from '#layers/agents/shared/agents'
import { createAgentToken } from '#layers/agents/server/usecases/agents'

export default defineApiHandler(async (event) => {
  const userId = await requireUserId(event)
  const input = await readValidated(event, createTokenSchema)
  setResponseStatus(event, 201)
  return createAgentToken(useAgentDeps(), userId, getRouterParam(event, 'slug') ?? '', getRouterParam(event, 'agentId') ?? '', input)
})
