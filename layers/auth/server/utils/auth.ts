import type { H3Event } from 'h3'
import type { AuthDeps } from '#layers/auth/server/usecases/auth'
import { createUserRepository } from '#layers/auth/server/infrastructure/user-repository'
import { createTokenRepository } from '#layers/auth/server/infrastructure/token-repository'
import { authenticateToken } from '#layers/auth/server/usecases/tokens'
import { createEmailVerificationRepository } from '#layers/auth/server/infrastructure/email-verification-repository'
import type { VerificationDeps } from '#layers/auth/server/usecases/verification'
import { rateLimited } from '#layers/core/shared/errors'
import type { RateLimiter } from '#layers/core/server/http/rate-limit'

/** Signup attempts per IP address: each account created also sends an email. */
export const SIGNUP_LIMIT = { max: 10, windowMs: 60 * 60 * 1000 }
/** Failed logins per IP address, against password guessing. Successful logins don't count. */
export const LOGIN_FAILURE_LIMIT = { max: 10, windowMs: 15 * 60 * 1000 }

/** Throws a 429 if `key` is over `limiter`'s limit. */
export function assertWithinLimit(limiter: RateLimiter, key: string, message: string): void {
  const result = limiter.check(key)
  if (!result.ok) {
    throw rateLimited(message, result.retryAfterMs)
  }
}

/** Composition root for the auth use-cases. */
export function useAuthDeps(): AuthDeps {
  return {
    users: createUserRepository(useDb()),
    hasher: { hash: hashPassword, verify: verifyPassword }
  }
}

/** Composition root for email verification. */
export function useVerificationDeps(event: H3Event): VerificationDeps {
  const db = useDb()
  return {
    users: createUserRepository(db),
    verifications: createEmailVerificationRepository(db),
    mailer: useMailer(),
    appUrl: useAppUrl(event)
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
