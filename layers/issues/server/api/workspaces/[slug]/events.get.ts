import { listEventTopics } from '#layers/issues/server/usecases/issues'
import { eventForClient } from '#layers/issues/shared/events'
import type { IssueEvent } from '#layers/issues/shared/events'

/**
 * Server-sent events: what changed in the teams the user belongs to (see IssueChange).
 * `?client=<tab id>` skips that tab's own changes; tab ids are never sent to anyone.
 */
export default defineApiHandler(async (event) => {
  const userId = await requireUserId(event)
  const subscription = await listEventTopics(useIssueDeps(event), userId, getRouterParam(event, 'slug') ?? '')
  const clientId = requestOrigin(event)
  return streamTopics<IssueEvent & Record<string, unknown>>(event, subscription, message => eventForClient(message, clientId))
})
