import type { H3Event } from 'h3'
import type { AuthDeps } from '#layers/auth/server/usecases/auth'
import { createUserRepository } from '#layers/auth/server/infrastructure/user-repository'
import { createTokenRepository } from '#layers/auth/server/infrastructure/token-repository'
import { authenticateToken } from '#layers/auth/server/usecases/tokens'

/** Composition root for the auth use-cases. */
export function useAuthDeps(): AuthDeps {
  return {
    users: createUserRepository(useDb()),
    hasher: { hash: hashPassword, verify: verifyPassword }
  }
}

/**
 * The user behind `Authorization: Bearer <token>`, or a 401 DomainError.
 * Only for token endpoints (like /mcp): cookies are never accepted there, and tokens
 * are never accepted on the cookie API, so neither can stand in for the other.
 */
export async function requireTokenUserId(event: H3Event): Promise<string> {
  const match = /^Bearer\s+(\S+)$/i.exec(getRequestHeader(event, 'authorization') ?? '')
  return authenticateToken({ tokens: createTokenRepository(useDb()) }, match?.[1] ?? '')
}

/** The signed-in user's id, or a 401. */
export async function requireUserId(event: H3Event): Promise<string> {
  const { user } = await requireUserSession(event)
  return user.id
}
