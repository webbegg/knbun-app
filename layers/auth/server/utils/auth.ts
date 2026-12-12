import type { H3Event } from 'h3'
import type { AuthDeps } from '#layers/auth/server/usecases/auth'
import { createUserRepository } from '#layers/auth/server/infrastructure/user-repository'
import { createTokenRepository } from '#layers/auth/server/infrastructure/token-repository'
import { authenticateToken } from '#layers/auth/server/usecases/tokens'
import { createEmailVerificationRepository } from '#layers/auth/server/infrastructure/email-verification-repository'
import type { EmailChangeDeps } from '#layers/auth/server/usecases/verification'
import { rateLimited, unauthorized } from '#layers/core/shared/errors'
import type { RateLimiter } from '#layers/core/server/http/rate-limit'
import { sessionSettings } from '#layers/auth/server/session/config'
import type { SessionSettings } from '#layers/auth/server/session/config'
import { readSession } from '#layers/auth/server/session/session'
import { hashPassword, verifyPassword } from '#layers/auth/server/session/hasher'

/** Signup attempts per IP address: each account created also sends an email. */
export const SIGNUP_LIMIT = { max: 10, windowMs: 60 * 60 * 1000 }
/**
 * Failed logins, against password guessing; successful logins don't count. Per account and
 * address, so someone sharing your network can't lock you out with a few wrong passwords,
 * plus a looser cap per address, so one machine can't try many accounts.
 */
export const LOGIN_FAILURES_PER_ACCOUNT = { max: 10, windowMs: 15 * 60 * 1000 }
export const LOGIN_FAILURES_PER_IP = { max: 50, windowMs: 15 * 60 * 1000 }
/**
 * Refused email-change requests per account (wrong password, address taken…), so a borrowed
 * session can neither guess the password nor look up which addresses have accounts.
 */
export const EMAIL_CHANGE_FAILURES = { max: 5, windowMs: 15 * 60 * 1000 }

/**
 * Counts an attempt against every `[limiter, key]`, or throws a 429 (counting none) if any is
 * over its limit. Returns a function that takes the attempt back.
 */
export function consumeLimits(limits: Array<[RateLimiter, string]>, message: string): () => void {
  const taken: Array<[RateLimiter, string]> = []
  // Safe to call twice: what was taken back is forgotten.
  const release = () => taken.splice(0).forEach(([limiter, key]) => limiter.release(key))
  for (const [limiter, key] of limits) {
    const result = limiter.consume(key)
    if (!result.ok) {
      release()
      throw rateLimited(message, result.retryAfterMs)
    }
    taken.push([limiter, key])
  }
  return release
}

/** Composition root for the auth use-cases. */
export function useAuthDeps(): AuthDeps {
  return {
    users: createUserRepository(useDb()),
    hasher: { hash: hashPassword, verify: verifyPassword }
  }
}

/** Composition root for email verification and email changes. */
export function useVerificationDeps(event: H3Event): EmailChangeDeps {
  const db = useDb()
  return {
    users: createUserRepository(db),
    verifications: createEmailVerificationRepository(db),
    mailer: useMailer(),
    hasher: { verify: verifyPassword },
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
