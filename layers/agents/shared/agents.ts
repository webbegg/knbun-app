import { Schema } from 'effect'
import { TokenSummary } from '#layers/auth/shared/tokens'

/** Words the MCP tools read as "nobody" or "the caller" where a member's name is expected. */
export const NOBODY_WORDS = ['none', 'nobody', 'unassigned', 'no assignee'] as const
export const SELF_WORD = 'me'
const RESERVED_NAMES = new Set<string>([...NOBODY_WORDS, SELF_WORD])

const TokenName = Schema.Trim.check(Schema.isMinLength(1, { message: 'Enter a name' }), Schema.isMaxLength(48, { message: 'Use at most 48 characters' }))

/** An agent's name: what the MCP tools and people call it, so not a word they read specially. */
export const AgentName = TokenName.check(Schema.makeFilter(name => !RESERVED_NAMES.has(name.toLowerCase()) || 'That name is reserved'))

export const CreateAgentPayload = Schema.Struct({ name: AgentName })
export const CreateTokenPayload = Schema.Struct({ name: TokenName })

/** What a client sends; the decoded name is trimmed. */
export type CreateAgentInput = typeof CreateAgentPayload.Encoded
export type CreateTokenInput = typeof CreateTokenPayload.Encoded

export const AgentToken = TokenSummary
export type AgentToken = TokenSummary

/** A workspace member that works through API tokens instead of a password. */
export const Agent = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  createdAt: Schema.Number,
  tokens: Schema.mutable(Schema.Array(AgentToken))
})
export type Agent = typeof Agent.Type
export const Agents = Schema.mutable(Schema.Array(Agent))

/** Returned once, when a token is created: `token` is the only copy of the secret. */
export const CreatedToken = Schema.Struct({ token: Schema.String, summary: AgentToken })
export type CreatedToken = typeof CreatedToken.Type

/** A new agent, with the secret of its first token. */
export const CreatedAgent = Schema.Struct({ agent: Agent, token: Schema.String })
export type CreatedAgent = typeof CreatedAgent.Type
