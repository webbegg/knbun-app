import type { SessionData } from '#layers/auth/shared/session'

/** `null` until the session has been loaded once, then `{ user }` or `{}`. */
export type SessionState = SessionData | null

/**
 * Loads the session into `state` (GET /api/auth/session through `fetcher`). A failed
 * request counts as signed out, so the app still starts and shows the login page.
 */
export async function loadSession(fetcher: () => Promise<SessionData>, state: { value: SessionState }): Promise<void> {
  try {
    const { user } = await fetcher()
    state.value = user ? { user } : {}
  } catch {
    state.value = {}
  }
}
