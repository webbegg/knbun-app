import { Clock, Effect } from 'effect'
import { Forbidden, NotFound } from '#layers/core/shared/errors'
import { Tokens } from '#layers/auth/server/domain/ports'
import { issueToken, revokeToken } from '#layers/auth/server/usecases/tokens'
import { Workspaces } from '#layers/workspace/server/domain/ports'
import type { Agent } from '../../shared/agents'
import { Agents } from '../domain/ports'

const FIRST_TOKEN_NAME = 'Default'

/** The workspace, if the actor may manage its agents. Outsiders get not_found so slugs can't be probed. */
const requireManager = Effect.fn(function* (actorId: string, slug: string) {
  const membership = yield* (yield* Workspaces).findMembership(slug, actorId)
  if (!membership) {
    return yield* new NotFound({ message: 'Workspace not found' })
  }
  if (membership.role === 'member') {
    return yield* new Forbidden({ message: 'Only workspace owners and admins can manage agents' })
  }
  return membership.workspace
})

const requireAgent = Effect.fn(function* (actorId: string, slug: string, agentId: string) {
  const workspace = yield* requireManager(actorId, slug)
  if (!(yield* (yield* Agents).isInWorkspace(workspace.id, agentId))) {
    return yield* new NotFound({ message: 'Agent not found' })
  }
  return workspace
})

export const listAgents = Effect.fn('agents.list')(function* (actorId: string, slug: string) {
  const workspace = yield* requireManager(actorId, slug)
  const agents = yield* (yield* Agents).listInWorkspace(workspace.id)
  const tokens = yield* (yield* Tokens).listForUsers(agents.map(a => a.id))
  return agents.map((agent): Agent => ({ ...agent, tokens: tokens.filter(t => t.userId === agent.id) }))
})

/** Creates the agent with a first token. The secret is in the result and nowhere else. */
export const createAgent = Effect.fn('agents.create')(function* (actorId: string, slug: string, { name }: { name: string }) {
  const workspace = yield* requireManager(actorId, slug)
  const record = { id: crypto.randomUUID(), name, createdAt: yield* Clock.currentTimeMillis }
  yield* (yield* Agents).create(workspace.id, record)
  const { token, summary } = yield* issueToken(record.id, FIRST_TOKEN_NAME)
  return { agent: { ...record, tokens: [summary] } satisfies Agent, token }
})

export const createAgentToken = Effect.fn('agents.createToken')(function* (actorId: string, slug: string, agentId: string, { name }: { name: string }) {
  yield* requireAgent(actorId, slug, agentId)
  return yield* issueToken(agentId, name)
})

export const revokeAgentToken = Effect.fn('agents.revokeToken')(function* (actorId: string, slug: string, agentId: string, tokenId: string) {
  yield* requireAgent(actorId, slug, agentId)
  yield* revokeToken(agentId, tokenId)
})

export const removeAgent = Effect.fn('agents.remove')(function* (actorId: string, slug: string, agentId: string) {
  const workspace = yield* requireAgent(actorId, slug, agentId)
  yield* (yield* Agents).remove(workspace.id, agentId, actorId, yield* Clock.currentTimeMillis)
})
