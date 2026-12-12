import { forbidden, notFound } from '#layers/core/shared/errors'
import { issueToken, revokeToken } from '#layers/auth/server/usecases/tokens'
import type { TokenDeps } from '#layers/auth/server/usecases/tokens'
import type { WorkspaceRepository } from '#layers/workspace/server/domain/ports'
import { createAgentSchema, createTokenSchema } from '../../shared/agents'
import type { Agent, CreateAgentInput, CreateTokenInput, CreatedToken } from '../../shared/agents'
import type { AgentRepository } from '../domain/ports'

export interface AgentDeps {
  agents: AgentRepository
  workspaces: Pick<WorkspaceRepository, 'findMembership'>
  tokens: TokenDeps
}

const FIRST_TOKEN_NAME = 'Default'

/** The workspace, if the actor may manage its agents. Outsiders get not_found so slugs can't be probed. */
async function requireManager({ workspaces }: AgentDeps, actorId: string, slug: string) {
  const membership = await workspaces.findMembership(slug, actorId)
  if (!membership) {
    throw notFound('Workspace not found')
  }
  if (membership.role === 'member') {
    throw forbidden('Only workspace owners and admins can manage agents')
  }
  return membership.workspace
}

async function requireAgent(deps: AgentDeps, actorId: string, slug: string, agentId: string) {
  const workspace = await requireManager(deps, actorId, slug)
  if (!await deps.agents.isInWorkspace(workspace.id, agentId)) {
    throw notFound('Agent not found')
  }
  return workspace
}

export async function listAgents(deps: AgentDeps, actorId: string, slug: string): Promise<Agent[]> {
  const workspace = await requireManager(deps, actorId, slug)
  const agents = await deps.agents.listInWorkspace(workspace.id)
  const tokens = await deps.tokens.tokens.listForUsers(agents.map(a => a.id))
  return agents.map(agent => ({ ...agent, tokens: tokens.filter(t => t.userId === agent.id) }))
}

/** Creates the agent with a first token. The secret is in the result and nowhere else. */
export async function createAgent(deps: AgentDeps, actorId: string, slug: string, input: CreateAgentInput): Promise<{ agent: Agent, token: string }> {
  const { name } = createAgentSchema.parse(input)
  const workspace = await requireManager(deps, actorId, slug)
  const record = { id: crypto.randomUUID(), name, createdAt: (deps.tokens.now ?? Date.now)() }
  await deps.agents.create(workspace.id, record)
  const { token, summary } = await issueToken(deps.tokens, record.id, FIRST_TOKEN_NAME)
  return { agent: { ...record, tokens: [summary] }, token }
}

export async function createAgentToken(deps: AgentDeps, actorId: string, slug: string, agentId: string, input: CreateTokenInput): Promise<CreatedToken> {
  const { name } = createTokenSchema.parse(input)
  await requireAgent(deps, actorId, slug, agentId)
  return issueToken(deps.tokens, agentId, name)
}

export async function revokeAgentToken(deps: AgentDeps, actorId: string, slug: string, agentId: string, tokenId: string): Promise<void> {
  await requireAgent(deps, actorId, slug, agentId)
  await revokeToken(deps.tokens, agentId, tokenId)
}

export async function removeAgent(deps: AgentDeps, actorId: string, slug: string, agentId: string): Promise<void> {
  const workspace = await requireAgent(deps, actorId, slug, agentId)
  await deps.agents.remove(workspace.id, agentId, actorId, (deps.tokens.now ?? Date.now)())
}
