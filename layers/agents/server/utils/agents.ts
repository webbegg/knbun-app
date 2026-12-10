import type { AgentDeps } from '#layers/agents/server/usecases/agents'
import { createAgentRepository } from '#layers/agents/server/infrastructure/agent-repository'
import { createTokenRepository } from '#layers/auth/server/infrastructure/token-repository'
import { createWorkspaceRepository } from '#layers/workspace/server/infrastructure/workspace-repository'

/** Composition root for the agent use-cases. */
export function useAgentDeps(): AgentDeps {
  const db = useDb()
  return {
    agents: createAgentRepository(db),
    workspaces: createWorkspaceRepository(db),
    tokens: { tokens: createTokenRepository(db) }
  }
}
