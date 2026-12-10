import { eq } from 'drizzle-orm'
import type { Db } from '#layers/core/server/db/client'
import { users } from '../db/schema'
import type { UserRepository } from '../domain/ports'

export function createUserRepository(db: Db): UserRepository {
  return {
    async findByEmail(email) {
      const [row] = await db
        .select({ id: users.id, email: users.email, name: users.name, passwordHash: users.passwordHash, kind: users.kind })
        .from(users)
        .where(eq(users.email, email))
        .limit(1)
      return row
    },

    async create(user) {
      // The unique index is the source of truth, so two racing signups cannot both win.
      const [row] = await db
        .insert(users)
        .values(user)
        .onConflictDoNothing({ target: users.email })
        .returning({ id: users.id, email: users.email, name: users.name })
      return row
    }
  }
}
