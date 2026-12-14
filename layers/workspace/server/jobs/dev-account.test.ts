import { Effect, Layer } from 'effect'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '#layers/core/server/db/client'
import { createTestDb } from '#layers/core/server/db/testing'
import { Users } from '#layers/auth/server/domain/ports'
import { usersFrom } from '#layers/auth/server/infrastructure/auth-layers'
import { createUserRepository } from '#layers/auth/server/infrastructure/user-repository'
import { PasswordHasher, verifyPassword } from '#layers/auth/server/session/hasher'
import { DEFAULT_WORKFLOW_STATES } from '../../shared/domain'
import { createWorkspaceRepository } from '../infrastructure/workspace-repository'
import { workspacesLayer } from '../infrastructure/workspaces-layer'
import { DEV_ACCOUNT, ensureDevAccount } from './dev-account'

describe('the dev account', () => {
  let db: Db
  const run = () => Effect.runPromise(ensureDevAccount.pipe(Effect.provide(Layer.mergeAll(
    Layer.succeed(Users, usersFrom(Effect.succeed(createUserRepository(db)))),
    PasswordHasher.layer,
    workspacesLayer(createWorkspaceRepository(db))
  ))))
  const devUser = () => createUserRepository(db).findByEmail(DEV_ACCOUNT.email)
  const workspacesOf = (userId: string) => createWorkspaceRepository(db).listForUser(userId)

  beforeEach(async () => {
    db = await createTestDb()
  })

  it('is created verified, with its password, owning the Dev workspace', async () => {
    await run()

    const user = await devUser()
    expect(user).toMatchObject({ email: 'dev@knbun.local', kind: 'human', emailVerified: true })
    expect(await verifyPassword(user!.passwordHash, DEV_ACCOUNT.password)).toBe(true)
    const membership = await createWorkspaceRepository(db).findMembership('dev', user!.id)
    expect(membership).toMatchObject({ role: 'owner', workspace: { name: 'Dev', slug: 'dev' } })
  })

  it('is left as it is on later starts', async () => {
    await run()
    const first = await devUser()

    await run()

    expect((await devUser())!.passwordHash).toBe(first!.passwordHash)
    expect(await workspacesOf(first!.id)).toHaveLength(1)
  })

  it('gets the Dev workspace when it has none', async () => {
    await createUserRepository(db).create({ id: crypto.randomUUID(), email: DEV_ACCOUNT.email, name: 'Dev', passwordHash: 'x' })

    await run()

    const user = await devUser()
    expect(await workspacesOf(user!.id)).toMatchObject([{ slug: 'dev' }])
  })

  it('is never created under NODE_ENV=production, whoever runs it', async () => {
    const previous = process.env.NODE_ENV
    process.env.NODE_ENV = 'production'
    try {
      await run()
    } finally {
      process.env.NODE_ENV = previous
    }

    expect(await devUser()).toBeUndefined()
  })

  it('still starts when someone else has the dev workspace URL', async () => {
    const other = await createUserRepository(db).create({ id: crypto.randomUUID(), email: 'ana@example.com', name: 'Ana', passwordHash: 'x' })
    await createWorkspaceRepository(db).createWithDefaults({
      workspace: { id: crypto.randomUUID(), name: 'Dev', slug: 'dev' },
      ownerId: other!.id,
      team: { id: crypto.randomUUID(), name: 'Dev', key: 'DEV' },
      states: DEFAULT_WORKFLOW_STATES
    })

    await expect(run()).resolves.toBeUndefined()
    expect(await devUser()).toMatchObject({ emailVerified: true })
  })
})
