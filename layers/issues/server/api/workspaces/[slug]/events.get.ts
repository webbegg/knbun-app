import { listEventTopics } from '#layers/issues/server/usecases/issues'
import { eventForClient } from '#layers/issues/shared/events'
import type { LiveEvent } from '#layers/issues/shared/events'

/**
 * Server-sent events: what changed in the teams the user belongs to, and in what the
 * workspace shares (see LiveChange). `?client=<tab id>` skips that tab's own changes;
 * tab ids are never sent to anyone.
 */
export default defineApiHandler(async (event) => {
  const userId = await requireUserId(event)
  const subscription = await listEventTopics(useIssueDeps(event), userId, getRouterParam(event, 'slug') ?? '')
  const clientId = requestOrigin(event)
  return streamTopics<LiveEvent & Record<string, unknown>>(event, subscription, message => eventForClient(message, clientId))
})
