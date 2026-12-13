import { Effect, Layer } from 'effect'
import { Db } from '#layers/core/server/db/service'
import { effectPort } from '#layers/core/server/db/port'
import { EmailVerifications, Tokens, Users } from '../domain/ports'
import type { EmailVerificationRepository, TokenRepository, UserRepository } from '../domain/ports'
import { createTokenRepository } from './token-repository'
import { createUserRepository } from './user-repository'
import { createEmailVerificationRepository } from './email-verification-repository'

/** Runs a Promise repository's queries as Effects; a rejected query is a defect. */
const querying = <Repo>(repository: Effect.Effect<Repo>) =>
  <A>(query: (repo: Repo) => Promise<A>) => Effect.flatMap(repository, repo => Effect.promise(() => query(repo)))

export function usersFrom(repository: Effect.Effect<UserRepository>) {
  const run = querying(repository)
  return Users.of({
    findByEmail: email => run(repo => repo.findByEmail(email)),
    findById: id => run(repo => repo.findById(id)),
    create: user => run(repo => repo.create(user))
  })
}

export function emailVerificationsFrom(repository: Effect.Effect<EmailVerificationRepository>) {
  const run = querying(repository)
  return EmailVerifications.of({
    create: (link, limits) => run(repo => repo.create(link, limits)),
    delete: id => run(repo => repo.delete(id)),
    findByHash: tokenHash => run(repo => repo.findByHash(tokenHash)),
    retireChanges: (userId, exceptId, at) => run(repo => repo.retireChanges(userId, exceptId, at)),
    recent: (userId, since) => run(repo => repo.recent(userId, since)),
    consume: (id, at) => run(repo => repo.consume(id, at)),
    applyChange: (id, at) => run(repo => repo.applyChange(id, at))
  })
}

/** The live ports, over the app's database. */
export const AuthPortsLive = Layer.mergeAll(
  Layer.effect(Users, Effect.map(Effect.service(Db), db => usersFrom(Effect.map(db.client, createUserRepository)))),
  Layer.effect(EmailVerifications, Effect.map(Effect.service(Db), db => emailVerificationsFrom(Effect.map(db.client, createEmailVerificationRepository))))
)

/** API tokens, over the app's database. */
export const TokensLive = Layer.effect(Tokens, Effect.map(Effect.service(Db), db => Tokens.of(effectPort(Effect.map(db.client, createTokenRepository)))))

/** Over a given repository, for the use-case tests (`usecases/tokens-testing.ts`). */
export const tokensLayer = (repository: TokenRepository) => Layer.succeed(Tokens, Tokens.of(effectPort(Effect.succeed(repository))))

/** Over given repositories, for tests. */
export const authPortsLayer = (repositories: { users: UserRepository, verifications: EmailVerificationRepository }) => Layer.mergeAll(
  Layer.succeed(Users, usersFrom(Effect.succeed(repositories.users))),
  Layer.succeed(EmailVerifications, emailVerificationsFrom(Effect.succeed(repositories.verifications)))
)
