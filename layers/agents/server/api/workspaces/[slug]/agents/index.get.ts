import { listAgents } from '#layers/agents/server/usecases/agents'

export default defineApiHandler(async (event) => {
  const userId = await requireUserId(event)
  return listAgents(useAgentDeps(), userId, getRouterParam(event, 'slug') ?? '')
})
