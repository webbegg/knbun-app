import { Effect } from 'effect'
import { HttpApiBuilder } from 'effect/http-api'
import { Api } from '#layers/core/shared/api'
import type { DomainFailure } from '#layers/core/shared/errors'
import { respondErrors } from '#layers/core/server/http/errors'
import { CurrentUser } from '#layers/auth/shared/session'
import * as UseCases from '../usecases/agents'

/** The signed-in user's id, then `use`, answering domain failures. Agent changes announce nothing. */
const asUser = <A, E extends DomainFailure, R>(use: (userId: string) => Effect.Effect<A, E, R>) =>
  respondErrors(Effect.flatMap(CurrentUser, user => use(user.id)))

export const AgentsHandlers = HttpApiBuilder.group(Api, 'agents', handlers => Effect.succeed(handlers
  .handle('list', ({ params }) => asUser(userId => UseCases.listAgents(userId, params.slug)))
  .handle('create', ({ params, payload }) => asUser(userId => UseCases.createAgent(userId, params.slug, payload)))
  .handle('remove', ({ params }) => asUser(userId => UseCases.removeAgent(userId, params.slug, params.agentId)))
  .handle('createToken', ({ params, payload }) => asUser(userId => UseCases.createAgentToken(userId, params.slug, params.agentId, payload)))
  .handle('revokeToken', ({ params }) => asUser(userId => UseCases.revokeAgentToken(userId, params.slug, params.agentId, params.tokenId)))
))
