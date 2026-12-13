import type { H3Event } from 'h3'
import { unauthorized } from '#layers/core/shared/errors'
import { sessionSettings } from '#layers/auth/server/session/config'
import type { SessionSettings } from '#layers/auth/server/session/config'
import { readSession } from '#layers/auth/server/session/session'

// What the old Nitro routes of other domains still use. The auth endpoints themselves are
// HttpApi handlers (layers/auth/server/http/auth.ts).

/**
 * The session cookie settings, from NUXT_SESSION_PASSWORD. The Nitro startup plugin calls
 * this first, so a missing or short password stops the server before it serves anything.
 */
export function useSessionSettings(): SessionSettings {
  return sessionSettings({ password: useRuntimeConfig().session.password, secure: !import.meta.dev })
}

/** The signed-in user's id, or a 401. */
export async function requireUserId(event: H3Event): Promise<string> {
  const { user } = await readSession(event, useSessionSettings())
  if (!user) {
    throw unauthorized()
  }
  return user.id
}
