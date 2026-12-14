import { beforeEach, describe, expect, it } from 'vitest'
import { createTestDb } from '#layers/core/server/db/testing'
import type { Db } from '#layers/core/server/db/client'
import { NotFound } from '#layers/core/shared/errors'
import { users } from '../db/schema'
import { createTokenRepository } from '../infrastructure/token-repository'
import { TOKEN_PREFIX } from './tokens'
import { authenticateToken, issueSessionToken, issueToken, revokeSessionTokens, revokeToken } from './tokens-testing'
import type { TokenDeps } from './tokens-testing'

describe('API tokens', () => {
  let db: Db
  let deps: TokenDeps
  let clock: number

  beforeEach(async () => {
    db = await createTestDb()
    clock = 1_000_000
    deps = { tokens: createTokenRepository(db), now: () => clock }
    await db.insert(users).values({ id: 'bot', email: 'bot@agents.knbun.invalid', name: 'Bot', passwordHash: '', kind: 'agent' })
  })

  it('shows the secret once and stores only its hash', async () => {
    const { token, summary } = await issueToken(deps, 'bot', 'laptop')

    expect(token.startsWith(TOKEN_PREFIX)).toBe(true)
    expect(token.length).toBeGreaterThan(40)
    expect(summary).toEqual({ id: expect.any(String), userId: 'bot', name: 'laptop', prefix: token.slice(0, 12), createdAt: expect.any(Number), lastUsedAt: null })
    expect(JSON.stringify(await deps.tokens.listForUsers(['bot']))).not.toContain(token)
  })

  it('authenticates a valid token as its user and records when it was used', async () => {
    const { token } = await issueToken(deps, 'bot', 'ci')

    expect(await authenticateToken(deps, token)).toEqual({ userId: 'bot', sessionId: null })
    expect((await deps.tokens.listForUsers(['bot']))[0]?.lastUsedAt).toBe(clock)
  })

  it('rejects unknown, malformed and revoked tokens with the same error', async () => {
    const { token, summary } = await issueToken(deps, 'bot', 'ci')
    await revokeToken(deps, 'bot', summary.id)

    for (const raw of [token, `${TOKEN_PREFIX}nope`, 'Bearer x', '', 'x'.repeat(5000)]) {
      await expect(authenticateToken(deps, raw)).rejects.toMatchObject({ code: 'unauthorized' })
    }
    expect(await deps.tokens.listForUsers(['bot'])).toEqual([])
  })

  it('only revokes a token that belongs to the given user', async () => {
    const { token, summary } = await issueToken(deps, 'bot', 'ci')

    await expect(revokeToken(deps, 'someone-else', summary.id)).rejects.toBeInstanceOf(NotFound)
    expect((await authenticateToken(deps, token)).userId).toBe('bot')
  })

  describe('session tokens (M2 S3)', () => {
    it('authenticate as their user with their session until they expire, then with the same 401', async () => {
      const token = await issueSessionToken(deps, 'bot', 'sess-1', clock + 1000)

      expect(await authenticateToken(deps, token)).toEqual({ userId: 'bot', sessionId: 'sess-1' })
      clock += 1000
      await expect(authenticateToken(deps, token)).rejects.toMatchObject({ code: 'unauthorized', message: 'Invalid or revoked token' })
    })

    it('are revoked by session, leaving other tokens alone', async () => {
      const session = await issueSessionToken(deps, 'bot', 'sess-1', clock + 60_000)
      const other = await issueSessionToken(deps, 'bot', 'sess-2', clock + 60_000)

      await revokeSessionTokens(deps, 'sess-1')

      await expect(authenticateToken(deps, session)).rejects.toMatchObject({ code: 'unauthorized' })
      expect((await authenticateToken(deps, other)).sessionId).toBe('sess-2')
    })

    it('are not listed with the user\'s tokens', async () => {
      await issueToken(deps, 'bot', 'ci')
      await issueSessionToken(deps, 'bot', 'sess-1', clock + 60_000)

      expect((await deps.tokens.listForUsers(['bot'])).map(t => t.name)).toEqual(['ci'])
    })
  })
})
