import { z } from 'zod'
import type { TokenSummary } from '#layers/auth/shared/tokens'

export const createAgentSchema = z.object({
  name: z.string().trim().min(1).max(48)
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
