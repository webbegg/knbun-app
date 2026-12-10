import { z } from 'zod'
import type { TokenSummary } from '#layers/auth/shared/tokens'

/** Words the MCP tools read as "nobody" or "the caller" where a member's name is expected. */
export const NOBODY_WORDS = ['none', 'nobody', 'unassigned', 'no assignee'] as const
export const SELF_WORD = 'me'
const RESERVED_NAMES = new Set<string>([...NOBODY_WORDS, SELF_WORD])

export const createAgentSchema = z.object({
  name: z.string().trim().min(1).max(48)
    .refine(name => !RESERVED_NAMES.has(name.toLowerCase()), 'That name is reserved')
})

export const createTokenSchema = z.object({
  name: z.string().trim().min(1).max(48)
})

export type CreateAgentInput = z.infer<typeof createAgentSchema>
export type CreateTokenInput = z.infer<typeof createTokenSchema>

export type AgentToken = TokenSummary

/** A workspace member that works through API tokens instead of a password. */
export interface Agent {
  id: string
  name: string
  createdAt: number
  tokens: AgentToken[]
}

/** Returned once, when a token is created: `token` is the only copy of the secret. */
export interface CreatedToken {
  token: string
  summary: AgentToken
}
