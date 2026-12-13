import { sessionSettings } from '#layers/auth/server/session/config'
import type { SessionSettings } from '#layers/auth/server/session/config'

/**
 * The session cookie settings, from NUXT_SESSION_PASSWORD. The Nitro startup plugin calls
 * this first, so a missing or short password stops the server before it serves anything.
 */
export function useSessionSettings(): SessionSettings {
  return sessionSettings({ password: useRuntimeConfig().session.password, secure: !import.meta.dev })
}
