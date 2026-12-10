import { notFound, unauthorized } from '#layers/core/shared/errors'
import type { TokenRepository, TokenSummary } from '../domain/ports'

export interface TokenDeps {
  tokens: TokenRepository
  now?: () => number
}

/** Every token starts with this, so secret scanners and people can recognise one. */
export const TOKEN_PREFIX = 'knbun_'

// 32 random bytes in base64url: 43 characters.
const TOKEN_PATTERN = /^knbun_[\w-]{43}$/
// Writing lastUsedAt on every request would turn each read into a write.
const MARK_USED_EVERY_MS = 60_000

function generateSecret(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  return TOKEN_PREFIX + btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

// Tokens are long random secrets, so a fast hash is enough (no salt or KDF needed).
async function hashToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('')
}

/** Creates a token for the user. The secret is returned only here. */
export async function issueToken({ tokens, now = Date.now }: TokenDeps, userId: string, name: string): Promise<{ token: string, summary: TokenSummary }> {
  const token = generateSecret()
  const summary: TokenSummary = { id: crypto.randomUUID(), userId, name, prefix: token.slice(0, 12), createdAt: now(), lastUsedAt: null }
  await tokens.create({ id: summary.id, userId, name, prefix: summary.prefix, createdAt: summary.createdAt, tokenHash: await hashToken(token) })
  return { token, summary }
}

/** The id of the user the token belongs to. Every failure is the same 401. */
export async function authenticateToken({ tokens, now = Date.now }: TokenDeps, token: string): Promise<string> {
  const found = TOKEN_PATTERN.test(token) ? await tokens.findActiveByHash(await hashToken(token)) : undefined
  if (!found) {
    throw unauthorized('Invalid or revoked token')
  }
  const at = now()
  if (found.lastUsedAt === null || at - found.lastUsedAt >= MARK_USED_EVERY_MS) {
    await tokens.markUsed(found.id, at)
  }
  return found.userId
}

export async function revokeToken({ tokens, now = Date.now }: TokenDeps, userId: string, tokenId: string): Promise<void> {
  if (!await tokens.revoke(tokenId, userId, now())) {
    throw notFound('Token not found')
  }
}
