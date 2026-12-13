import { Clock, Effect, Layer, Schema } from 'effect'
import { Invalid } from '#layers/core/shared/errors'
import { runUseCase } from '#layers/core/server/use-case-testing'
import { clockAt } from '#layers/core/server/clock'
import type { Tokens } from '#layers/auth/server/domain/ports'
import { tokensLayer } from '#layers/auth/server/infrastructure/auth-layers'
import type { TokenDeps } from '#layers/auth/server/usecases/tokens-testing'
import type { WorkspaceRepository, Workspaces } from '#layers/workspace/server/domain/ports'
import { workspacesLayer } from '#layers/workspace/server/infrastructure/workspaces-layer'
import { CreateAgentPayload, CreateTokenPayload } from '../../shared/agents'
import type { Agent, CreateAgentInput, CreatedAgent, CreatedToken, CreateTokenInput } from '../../shared/agents'
import type { AgentRepository, Agents } from '../domain/ports'
import { agentsLayer } from '../infrastructure/agents-layer'
import * as UseCases from './agents'

// The agents use-cases as Promises over test repositories, with `(deps, ...args)`
// signatures, for the use-case and MCP tests. Failures reject as the tagged error.

export interface AgentDeps {
  agents: AgentRepository
  workspaces: WorkspaceRepository
  tokens: TokenDeps
}

const run = <A, E>(deps: AgentDeps, effect: Effect.Effect<A, E, Agents | Tokens | Workspaces>) => runUseCase(effect.pipe(
  Effect.provide(Layer.mergeAll(agentsLayer(deps.agents), tokensLayer(deps.tokens.tokens), workspacesLayer(deps.workspaces))),
  Effect.provideService(Clock.Clock, clockAt(deps.tokens.now ?? Date.now))
))

/** Validates `input` as the API does (and the old use-cases did, before anything else). */
const decode = <S extends Schema.Decoder<unknown>>(schema: S, input: unknown) =>
  Schema.decodeUnknownEffect(schema)(input).pipe(Effect.mapError(error => new Invalid({ message: error.message })))

export const listAgents = (deps: AgentDeps, actorId: string, slug: string): Promise<Agent[]> =>
  run(deps, UseCases.listAgents(actorId, slug))

export const createAgent = (deps: AgentDeps, actorId: string, slug: string, input: CreateAgentInput): Promise<CreatedAgent> =>
  run(deps, Effect.flatMap(decode(CreateAgentPayload, input), data => UseCases.createAgent(actorId, slug, data)))

export const createAgentToken = (deps: AgentDeps, actorId: string, slug: string, agentId: string, input: CreateTokenInput): Promise<CreatedToken> =>
  run(deps, Effect.flatMap(decode(CreateTokenPayload, input), data => UseCases.createAgentToken(actorId, slug, agentId, data)))

export const revokeAgentToken = (deps: AgentDeps, actorId: string, slug: string, agentId: string, tokenId: string): Promise<void> =>
  run(deps, UseCases.revokeAgentToken(actorId, slug, agentId, tokenId))

export const removeAgent = (deps: AgentDeps, actorId: string, slug: string, agentId: string): Promise<void> =>
  run(deps, UseCases.removeAgent(actorId, slug, agentId))
