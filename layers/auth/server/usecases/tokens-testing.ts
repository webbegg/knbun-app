import { Clock, Effect } from 'effect'
import { runUseCase } from '#layers/core/server/use-case-testing'
import { clockAt } from '#layers/core/server/clock'
import type { Tokens, TokenRepository, TokenSummary } from '../domain/ports'
import { tokensLayer } from '../infrastructure/auth-layers'
import * as UseCases from './tokens'

// The token use-cases as Promises over a test repository, with `(deps, ...args)`
// signatures, for the use-case tests. Failures reject as the tagged error.

export interface TokenDeps {
  tokens: TokenRepository
  now?: () => number
}

const run = <A, E>(deps: TokenDeps, effect: Effect.Effect<A, E, Tokens>) => runUseCase(effect.pipe(
  Effect.provide(tokensLayer(deps.tokens)),
  Effect.provideService(Clock.Clock, clockAt(deps.now ?? Date.now))
))

export const issueToken = (deps: TokenDeps, userId: string, name: string): Promise<{ token: string, summary: TokenSummary }> =>
  run(deps, UseCases.issueToken(userId, name))

export const authenticateToken = (deps: TokenDeps, token: string): Promise<{ userId: string, sessionId: string | null }> =>
  run(deps, UseCases.authenticateToken(token))

export const issueSessionToken = (deps: TokenDeps, userId: string, sessionId: string, expiresAt: number): Promise<string> =>
  run(deps, UseCases.issueSessionToken(userId, sessionId, expiresAt))

export const revokeSessionTokens = (deps: TokenDeps, sessionId: string): Promise<void> =>
  run(deps, UseCases.revokeSessionTokens(sessionId))

export const revokeToken = (deps: TokenDeps, userId: string, tokenId: string): Promise<void> =>
  run(deps, UseCases.revokeToken(userId, tokenId))
