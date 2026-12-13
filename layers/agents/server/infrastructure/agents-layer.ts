import { Effect, Layer } from 'effect'
import { Db } from '#layers/core/server/db/service'
import { effectPort } from '#layers/core/server/db/port'
import { ACTIVITIES_PER_SESSION_MAX, ARTIFACTS_PER_SESSION_MAX, OPEN_SESSIONS_PER_WORKSPACE_MAX } from '../../shared/sessions'
import { Agents, AgentSessions, SessionLimits } from '../domain/ports'
import type { AgentRepository } from '../domain/ports'
import { createAgentRepository } from './agent-repository'
import { createSessionRepository } from './session-repository'

export const SessionLimitsLive = Layer.succeed(SessionLimits, SessionLimits.of({
  openPerWorkspace: OPEN_SESSIONS_PER_WORKSPACE_MAX,
  activitiesPerSession: ACTIVITIES_PER_SESSION_MAX,
  artifactsPerSession: ARTIFACTS_PER_SESSION_MAX
}))

/** The live ports, over the app's database: agents, their sessions and the session caps. */
export const AgentsLive = Layer.mergeAll(
  Layer.effect(Agents, Effect.map(Effect.service(Db), db => Agents.of(effectPort(Effect.map(db.client, createAgentRepository))))),
  Layer.effect(AgentSessions, Effect.map(Effect.service(Db), db => AgentSessions.of(effectPort(Effect.map(db.client, createSessionRepository))))),
  SessionLimitsLive
)

/** Over a given repository, for the use-case tests (`usecases/testing.ts`). */
export const agentsLayer = (repository: AgentRepository) => Layer.succeed(Agents, Agents.of(effectPort(Effect.succeed(repository))))
