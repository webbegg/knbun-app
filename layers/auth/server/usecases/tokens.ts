import { Clock, Effect } from 'effect'
import { NotFound, Unauthorized } from '#layers/core/shared/errors'
import { Tokens } from '../domain/ports'
import type { TokenSummary } from '../domain/ports'
import { generateSecret, hashSecret, secretPattern } from '../domain/secrets'

/** Every token starts with this, so secret scanners and people can recognise one. */
export const TOKEN_PREFIX = 'knbun_'

const TOKEN_PATTERN = secretPattern(TOKEN_PREFIX)
// Writing lastUsedAt on every request would turn each read into a write.
const MARK_USED_EVERY_MS = 60_000

const hashToken = (token: string) => Effect.promise(() => hashSecret(token))

/** Creates a token for the user. The secret is returned only here. */
export const issueToken = Effect.fn('tokens.issue')(function* (userId: string, name: string) {
  const token = generateSecret(TOKEN_PREFIX)
  const summary: TokenSummary = { id: crypto.randomUUID(), userId, name, prefix: token.slice(0, 12), createdAt: yield* Clock.currentTimeMillis, lastUsedAt: null }
  yield* (yield* Tokens).create({ id: summary.id, userId, name, prefix: summary.prefix, createdAt: summary.createdAt, tokenHash: yield* hashToken(token) })
  return { token, summary }
})

/**
 * Creates a token bound to an agent session, working until `expiresAt` (M2 S3). The secret
 * is returned only here. It is never listed with the user's tokens.
 */
export const issueSessionToken = Effect.fn('tokens.issueForSession')(function* (userId: string, sessionId: string, expiresAt: number) {
  const token = generateSecret(TOKEN_PREFIX)
  yield* (yield* Tokens).create({
    id: crypto.randomUUID(),
    userId,
    name: `Session ${sessionId.slice(0, 8)}`,
    prefix: token.slice(0, 12),
    createdAt: yield* Clock.currentTimeMillis,
    tokenHash: yield* hashToken(token),
    sessionId,
    expiresAt
  })
  return token
})

/** Revokes the session's tokens (the agents layer calls it when a session ends, D14). */
export const revokeSessionTokens = Effect.fn('tokens.revokeForSession')(function* (sessionId: string) {
  yield* (yield* Tokens).revokeForSession(sessionId, yield* Clock.currentTimeMillis)
})

/**
 * The user the token belongs to, and its session for a session token. Every failure (unknown,
 * revoked, expired) is the same 401. Session states are the agents layer's to check (D14).
 */
export const authenticateToken = Effect.fn('tokens.authenticate')(function* (token: string) {
  const tokens = yield* Tokens
  const found = TOKEN_PATTERN.test(token) ? yield* tokens.findActiveByHash(yield* hashToken(token)) : undefined
  const at = yield* Clock.currentTimeMillis
  if (!found || (found.expiresAt !== null && at >= found.expiresAt)) {
    return yield* new Unauthorized({ message: 'Invalid or revoked token' })
  }
  if (found.lastUsedAt === null || at - found.lastUsedAt >= MARK_USED_EVERY_MS) {
    yield* tokens.markUsed(found.id, at)
  }
  return { userId: found.userId, sessionId: found.sessionId }
})

export const revokeToken = Effect.fn('tokens.revoke')(function* (userId: string, tokenId: string) {
  if (!(yield* (yield* Tokens).revoke(tokenId, userId, yield* Clock.currentTimeMillis))) {
    return yield* new NotFound({ message: 'Token not found' })
  }
})
