import { Effect } from 'effect'
import { HttpApiBuilder } from 'effect/http-api'
import { Api } from '#layers/core/shared/api'
import type { DomainFailure } from '#layers/core/shared/errors'
import { respondErrors } from '#layers/core/server/http/errors'
import { CurrentUser } from '#layers/auth/shared/session'
import * as UseCases from '../usecases/agent-settings'

const asUser = <A, E extends DomainFailure, R>(use: (userId: string) => Effect.Effect<A, E, R>) =>
  respondErrors(Effect.flatMap(CurrentUser, user => use(user.id)))

export const AgentSettingsHandlers = HttpApiBuilder.group(Api, 'agentSettings', handlers => Effect.succeed(handlers
  .handle('get', ({ params }) => asUser(userId => UseCases.getAgentSettings(userId, params.slug)))
  .handle('update', ({ params, payload }) => asUser(userId => UseCases.updateAgentSettings(userId, params.slug, payload)))
  .handle('deleteApiKey', ({ params }) => asUser(userId => UseCases.deleteAgentApiKey(userId, params.slug)))
  .handle('test', ({ params }) => asUser(userId => UseCases.testAgent(userId, params.slug)))
))
