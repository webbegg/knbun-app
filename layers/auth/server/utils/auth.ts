import type { H3Event } from 'h3'
import { createTokenRepository } from '#layers/auth/server/infrastructure/token-repository'
import { authenticateToken } from '#layers/auth/server/usecases/token-facades'
import { unauthorized } from '#layers/core/shared/errors'
import { sessionSettings } from '#layers/auth/server/session/config'
import type { SessionSettings } from '#layers/auth/server/session/config'
import { readSession } from '#layers/auth/server/session/session'

// What the old Nitro routes of other domains still use. The auth endpoints themselves are
// HttpApi handlers (layers/auth/server/http/auth.ts).

/**
 * The user behind `Authorization: Bearer <token>`, or a 401 DomainError.
 * Only for token endpoints (like /mcp): cookies are never accepted there, and tokens
 * are never accepted on the cookie API, so neither can stand in for the other.
 */
export async function requireTokenUserId(event: H3Event): Promise<string> {
  const match = /^Bearer\s+(\S+)$/i.exec(getRequestHeader(event, 'authorization') ?? '')
  return authenticateToken({ tokens: createTokenRepository(useDb()) }, match?.[1] ?? '')
}

/**
 * The session cookie settings, from NUXT_SESSION_PASSWORD. The Nitro startup plugin calls
 * this first, so a missing or short password stops the server before it serves anything.
 */
export function useSessionSettings(): SessionSettings {
  return sessionSettings({ password: useRuntimeConfig().session.password, secure: !import.meta.dev })
}

/** The signed-in user's id, or a 401. */
export async function requireUserId(event: H3Event): Promise<string> {
  const { user } = await readSession(event, useSessionSettings())
  if (!user) {
    throw unauthorized()
  }
  return user.id
}
