import { beforeEach, describe, expect, it } from 'vitest'
import { createTestDb } from '#layers/core/server/db/testing'
import { Unauthorized } from '#layers/core/shared/errors'
import type { Db } from '#layers/core/server/db/client'
import { createUserRepository } from '../infrastructure/user-repository'
import { createEmailVerificationRepository } from '../infrastructure/email-verification-repository'
import type { LoginInput, SignupInput } from '../../shared/schemas'
import * as UseCases from './auth'
import { runAuth } from './testing'
import type { AuthTestDeps } from './testing'

// Deterministic stand-in for scrypt: the use-cases only need hash/verify symmetry.
const fakeHasher = {
  hash: async (plain: string) => `hashed:${plain}`,
  verify: async (hash: string, plain: string) => hash === `hashed:${plain}`
}

const signUp = (deps: AuthTestDeps, input: SignupInput) => runAuth(deps, UseCases.signUp(input))
const logIn = (deps: AuthTestDeps, input: LoginInput) => runAuth(deps, UseCases.logIn(input))

describe('auth use-cases', () => {
  let deps: AuthTestDeps
  let db: Db

  beforeEach(async () => {
    db = await createTestDb()
    deps = { users: createUserRepository(db), hasher: fakeHasher }
  })

  it('signs up a user and returns only public fields', async () => {
    const user = await signUp(deps, { email: 'ana@example.com', name: 'Ana', password: 'correct horse' })

    expect(user).toEqual({ id: expect.any(String), email: 'ana@example.com', name: 'Ana', emailVerified: false })
    expect(user).not.toHaveProperty('passwordHash')
  })

  it('rejects a second signup with the same email', async () => {
    await signUp(deps, { email: 'ana@example.com', name: 'Ana', password: 'correct horse' })

    await expect(signUp(deps, { email: 'ana@example.com', name: 'Other', password: 'battery staple' }))
      .rejects.toMatchObject({ code: 'conflict' })
  })

  it('logs in with the right password', async () => {
    const created = await signUp(deps, { email: 'ana@example.com', name: 'Ana', password: 'correct horse' })

    await expect(logIn(deps, { email: 'ana@example.com', password: 'correct horse' })).resolves.toEqual(created)
  })

  it('reports on login whether the email is verified', async () => {
    await deps.users.create({ id: 'old', email: 'old@example.com', name: 'Old', passwordHash: 'hashed:pw' })
    await createEmailVerificationRepository(db).create({ id: 'v', userId: 'old', email: 'old@example.com', tokenHash: 'h', createdAt: 1, expiresAt: Date.now() + 60_000 }, { cooldownMs: 0, perDay: 1 })
    await createEmailVerificationRepository(db).consume('v', 2)

    expect(await logIn(deps, { email: 'old@example.com', password: 'pw' })).toMatchObject({ emailVerified: true })
  })

  it('gives the same error for a wrong password and an unknown email', async () => {
    await signUp(deps, { email: 'ana@example.com', name: 'Ana', password: 'correct horse' })

    const wrongPassword = await logIn(deps, { email: 'ana@example.com', password: 'nope' }).catch(e => e)
    const unknownEmail = await logIn(deps, { email: 'ghost@example.com', password: 'nope' }).catch(e => e)

    expect(wrongPassword).toBeInstanceOf(Unauthorized)
    expect(wrongPassword.code).toBe('unauthorized')
    expect(unknownEmail.code).toBe(wrongPassword.code)
    expect(unknownEmail.message).toBe(wrongPassword.message)
  })

  it('never lets an agent account log in with a password', async () => {
    await deps.users.create({ id: 'bot', email: 'bot@agents.knbun.invalid', name: 'Bot', passwordHash: 'hashed:guess', kind: 'agent' })

    await expect(logIn(deps, { email: 'bot@agents.knbun.invalid', password: 'guess' })).rejects.toMatchObject({ code: 'unauthorized' })
  })
})
