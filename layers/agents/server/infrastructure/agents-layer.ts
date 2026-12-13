import { Effect, Layer } from 'effect'
import { Db } from '#layers/core/server/db/service'
import { effectPort } from '#layers/core/server/db/port'
import { Agents } from '../domain/ports'
import type { AgentRepository } from '../domain/ports'
import { createAgentRepository } from './agent-repository'

/** The live port, over the app's database. */
export const AgentsLive = Layer.effect(Agents, Effect.map(Effect.service(Db), db => Agents.of(effectPort(Effect.map(db.client, createAgentRepository)))))

/** Over a given repository, for the Promise facades (D11). */
export const agentsLayer = (repository: AgentRepository) => Layer.succeed(Agents, Agents.of(effectPort(Effect.succeed(repository))))
