import { Effect, Layer, Stream } from 'effect'
import { Db } from '#layers/core/server/db/service'
import { effectPort } from '#layers/core/server/db/port'
import { ACTIVITIES_PER_SESSION_MAX, ARTIFACTS_PER_SESSION_MAX, OPEN_SESSIONS_PER_WORKSPACE_MAX } from '../../shared/sessions'
import { AgentConfig, AgentRuns, Agents, AgentSessions, AgentSettingsStore, SessionLimits } from '../domain/ports'
import type { AgentRepository } from '../domain/ports'
import { AgentRuntime, RuntimeFailed } from '../agent/runtime'
import { AgentSlots } from '../agent/slots'
import { createAgentRepository } from './agent-repository'
import { createAgentRunRepository, createAgentSettingsRepository } from './agent-settings-repository'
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
  Layer.effect(AgentSettingsStore, Effect.map(Effect.service(Db), db => AgentSettingsStore.of(effectPort(Effect.map(db.client, createAgentSettingsRepository))))),
  Layer.effect(AgentRuns, Effect.map(Effect.service(Db), db => AgentRuns.of(effectPort(Effect.map(db.client, createAgentRunRepository))))),
  SessionLimitsLive
)

/** How knbun runs its own agent: the secret, the runtime and the process's run slots. */
export interface AgentPlatformOptions {
  /** `NUXT_AGENT_SECRET`; empty or missing means no API key can be stored. */
  secret?: string
  /** The live SDK adapter in Nitro, a scripted fake in tests; by default one that refuses every run. */
  runtime?: Layer.Layer<AgentRuntime>
}

const UnavailableRuntime = Layer.succeed(AgentRuntime, AgentRuntime.of({
  run: () => Stream.fail(new RuntimeFailed({ message: 'knbun\'s agent runtime is not available in this server' }))
}))

export const agentPlatformLayer = (options: AgentPlatformOptions = {}) => Layer.mergeAll(
  Layer.succeed(AgentConfig, AgentConfig.of({ secret: options.secret ?? '' })),
  AgentSlots.layer(),
  options.runtime ?? UnavailableRuntime
)

/** Over a given repository, for the use-case tests (`usecases/testing.ts`). */
export const agentsLayer = (repository: AgentRepository) => Layer.succeed(Agents, Agents.of(effectPort(Effect.succeed(repository))))
