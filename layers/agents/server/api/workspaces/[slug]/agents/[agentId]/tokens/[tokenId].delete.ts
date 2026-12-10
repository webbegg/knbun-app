import { revokeAgentToken } from '#layers/agents/server/usecases/agents'

export default defineApiHandler(async (event) => {
  const userId = await requireUserId(event)
  const params = { slug: getRouterParam(event, 'slug') ?? '', agentId: getRouterParam(event, 'agentId') ?? '', tokenId: getRouterParam(event, 'tokenId') ?? '' }
  await revokeAgentToken(useAgentDeps(), userId, params.slug, params.agentId, params.tokenId)
  setResponseStatus(event, 204)
  return null
})
