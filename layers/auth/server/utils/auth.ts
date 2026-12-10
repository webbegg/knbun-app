import type { H3Event } from 'h3'
import type { AuthDeps } from '#layers/auth/server/usecases/auth'
import { createUserRepository } from '#layers/auth/server/infrastructure/user-repository'

/** Composition root for the auth use-cases. */
export function useAuthDeps(): AuthDeps {
  return {
    users: createUserRepository(useDb()),
    hasher: { hash: hashPassword, verify: verifyPassword }
  }
}

/** The signed-in user's id, or a 401. */
export async function requireUserId(event: H3Event): Promise<string> {
  const { user } = await requireUserSession(event)
  return user.id
}
