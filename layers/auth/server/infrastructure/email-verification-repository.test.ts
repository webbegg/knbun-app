import { beforeEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { createTestDb } from '#layers/core/server/db/testing'
import type { Db } from '#layers/core/server/db/client'
import { emailVerifications, users } from '../db/schema'
import { createEmailVerificationRepository } from './email-verification-repository'

describe('email verification repository', () => {
  let db: Db
  const link = { id: 'l1', userId: 'ana', email: 'ana@example.com', tokenHash: 'h1', createdAt: 1_000, expiresAt: 999_999 }
  const limits = { cooldownMs: 60_000, perDay: 3 }

  beforeEach(async () => {
    db = await createTestDb()
    await db.insert(users).values({ id: 'ana', email: 'ana@example.com', name: 'Ana', passwordHash: 'x' })
  })

  it('does not use the link or verify when the account changed its address', async () => {
    const repo = createEmailVerificationRepository(db)
    await repo.create(link, limits)
    await db.update(users).set({ email: 'new@example.com' }).where(eq(users.id, 'ana'))

    expect(await repo.consume('l1', 2_000)).toBe(false)

    const [row] = await db.select().from(emailVerifications)
    expect(row!.usedAt).toBeNull()
    const [user] = await db.select().from(users)
    expect(user!.emailVerifiedAt).toBeNull()
  })

  it('uses a link once', async () => {
    const repo = createEmailVerificationRepository(db)
    await repo.create(link, limits)

    expect(await repo.consume('l1', 2_000)).toBe(true)
    expect(await repo.consume('l1', 3_000)).toBe(false)
    const [user] = await db.select().from(users)
    expect(user!.emailVerifiedAt?.getTime()).toBe(2_000)
  })

  it('creates at most one link per cooldown, even when asked at the same time', async () => {
    const repo = createEmailVerificationRepository(db)

    const created = await Promise.all([1, 2, 3, 4, 5].map(n => repo.create({ ...link, id: `l${n}`, tokenHash: `h${n}` }, limits)))

    expect(created.filter(Boolean)).toHaveLength(1)
    expect(await db.select().from(emailVerifications)).toHaveLength(1)
  })

  it('creates at most a few links a day', async () => {
    const repo = createEmailVerificationRepository(db)
    const at = (n: number) => ({ ...link, id: `l${n}`, tokenHash: `h${n}`, createdAt: 1_000 + n * 60_000 })

    expect(await repo.create(at(0), limits)).toBe(true)
    expect(await repo.create(at(1), limits)).toBe(true)
    expect(await repo.create(at(2), limits)).toBe(true)
    expect(await repo.create(at(3), limits)).toBe(false)
    expect(await repo.create({ ...at(4), createdAt: 1_000 + 24 * 60 * 60_000 }, limits)).toBe(true)
  })
})
