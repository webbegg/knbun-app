import { removeAgent } from '#layers/agents/server/usecases/agents'

export default defineApiHandler(async (event) => {
  const userId = await requireUserId(event)
  await removeAgent(useAgentDeps(), userId, getRouterParam(event, 'slug') ?? '', getRouterParam(event, 'agentId') ?? '')
  setResponseStatus(event, 204)
  return null
})
