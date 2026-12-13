import { Clock, Effect } from 'effect'
import { runFacade } from '#layers/core/server/facade'
import { clockAt } from '#layers/core/server/clock'
import type { Tokens, TokenRepository, TokenSummary } from '../domain/ports'
import { tokensLayer } from '../infrastructure/auth-layers'
import * as UseCases from './tokens'

// Promise facades over the token use-cases, with the old `(deps, ...args)` signatures, for
// the use-case tests. Removed in T11 (D11).

export interface TokenDeps {
  tokens: TokenRepository
  now?: () => number
}

const run = <A, E>(deps: TokenDeps, effect: Effect.Effect<A, E, Tokens>) => runFacade(effect.pipe(
  Effect.provide(tokensLayer(deps.tokens)),
  Effect.provideService(Clock.Clock, clockAt(deps.now ?? Date.now))
))

export const issueToken = (deps: TokenDeps, userId: string, name: string): Promise<{ token: string, summary: TokenSummary }> =>
  run(deps, UseCases.issueToken(userId, name))

export const authenticateToken = (deps: TokenDeps, token: string): Promise<string> =>
  run(deps, UseCases.authenticateToken(token))

export const revokeToken = (deps: TokenDeps, userId: string, tokenId: string): Promise<void> =>
  run(deps, UseCases.revokeToken(userId, tokenId))
