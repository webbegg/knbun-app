import { beforeEach, describe, expect, it } from 'vitest'
import { createTestDb } from '#layers/core/server/db/testing'
import { DomainError } from '#layers/core/shared/errors'
import { createUserRepository } from '../infrastructure/user-repository'
import type { PasswordHasher } from '../domain/ports'
import { logIn, signUp } from './auth'

// Deterministic stand-in for scrypt: the use-cases only need hash/verify symmetry.
const fakeHasher: PasswordHasher = {
  hash: async plain => `hashed:${plain}`,
  verify: async (hash, plain) => hash === `hashed:${plain}`
}

describe('auth use-cases', () => {
  let deps: Parameters<typeof signUp>[0]

  beforeEach(async () => {
    deps = { users: createUserRepository(await createTestDb()), hasher: fakeHasher }
  })

  it('signs up a user and returns only public fields', async () => {
    const user = await signUp(deps, { email: 'ana@example.com', name: 'Ana', password: 'correct horse' })

    expect(user).toEqual({ id: expect.any(String), email: 'ana@example.com', name: 'Ana' })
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

  it('gives the same error for a wrong password and an unknown email', async () => {
    await signUp(deps, { email: 'ana@example.com', name: 'Ana', password: 'correct horse' })

    const wrongPassword = await logIn(deps, { email: 'ana@example.com', password: 'nope' }).catch(e => e)
    const unknownEmail = await logIn(deps, { email: 'ghost@example.com', password: 'nope' }).catch(e => e)

    expect(wrongPassword).toBeInstanceOf(DomainError)
    expect(wrongPassword.code).toBe('unauthorized')
    expect(unknownEmail.code).toBe(wrongPassword.code)
    expect(unknownEmail.message).toBe(wrongPassword.message)
  })

  it('never lets an agent account log in with a password', async () => {
    await deps.users.create({ id: 'bot', email: 'bot@agents.knbun.invalid', name: 'Bot', passwordHash: 'hashed:guess', kind: 'agent' })

    await expect(logIn(deps, { email: 'bot@agents.knbun.invalid', password: 'guess' })).rejects.toMatchObject({ code: 'unauthorized' })
  })
})
