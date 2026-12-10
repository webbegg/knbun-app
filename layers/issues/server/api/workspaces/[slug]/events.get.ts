import { listEventTopics } from '#layers/issues/server/usecases/issues'

/** Server-sent events: what changed in the teams the user belongs to (see IssueEvent). */
export default defineApiHandler(async (event) => {
  const userId = await requireUserId(event)
  const topics = await listEventTopics(useIssueDeps(event), userId, getRouterParam(event, 'slug') ?? '')
  return streamTopics(event, topics)
})
