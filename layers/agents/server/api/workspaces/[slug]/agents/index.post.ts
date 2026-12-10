import { createAgentSchema } from '#layers/agents/shared/agents'
import { createAgent } from '#layers/agents/server/usecases/agents'

export default defineApiHandler(async (event) => {
  const userId = await requireUserId(event)
  const input = await readValidated(event, createAgentSchema)
  setResponseStatus(event, 201)
  return createAgent(useAgentDeps(), userId, getRouterParam(event, 'slug') ?? '', input)
})
