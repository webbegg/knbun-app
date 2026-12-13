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

/** The id of the user the token belongs to. Every failure is the same 401. */
export const authenticateToken = Effect.fn('tokens.authenticate')(function* (token: string) {
  const tokens = yield* Tokens
  const found = TOKEN_PATTERN.test(token) ? yield* tokens.findActiveByHash(yield* hashToken(token)) : undefined
  if (!found) {
    return yield* new Unauthorized({ message: 'Invalid or revoked token' })
  }
  const at = yield* Clock.currentTimeMillis
  if (found.lastUsedAt === null || at - found.lastUsedAt >= MARK_USED_EVERY_MS) {
    yield* tokens.markUsed(found.id, at)
  }
  return found.userId
})

export const revokeToken = Effect.fn('tokens.revoke')(function* (userId: string, tokenId: string) {
  if (!(yield* (yield* Tokens).revoke(tokenId, userId, yield* Clock.currentTimeMillis))) {
    return yield* new NotFound({ message: 'Token not found' })
  }
})
