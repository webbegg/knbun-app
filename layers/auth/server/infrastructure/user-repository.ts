import { eq } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
import type { Db } from '#layers/core/server/db/client'
import { users } from '../db/schema'
import type { UserRecord, UserRepository } from '../domain/ports'

export function createUserRepository(db: Db): UserRepository {
  async function findOne(where: SQL): Promise<UserRecord | undefined> {
    const [row] = await db
      .select({ id: users.id, email: users.email, name: users.name, passwordHash: users.passwordHash, kind: users.kind, emailVerifiedAt: users.emailVerifiedAt })
      .from(users)
      .where(where)
      .limit(1)
    if (!row) {
      return undefined
    }
    const { emailVerifiedAt, ...user } = row
    return { ...user, emailVerified: emailVerifiedAt !== null }
  }

  return {
    findByEmail: email => findOne(eq(users.email, email)),

    findById: id => findOne(eq(users.id, id)),

    async create(user) {
      // The unique index is the source of truth, so two racing signups cannot both win.
      const [row] = await db
        .insert(users)
        .values(user)
        .onConflictDoNothing({ target: users.email })
        .returning({ id: users.id, email: users.email, name: users.name })
      return row && { ...row, emailVerified: user.emailVerifiedAt !== undefined }
    }
  }
}
