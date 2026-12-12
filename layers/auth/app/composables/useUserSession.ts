import type { SessionState } from '../utils/session'
import { loadSession } from '../utils/session'

/**
 * The signed-in user. Loaded once at startup by the `session` plugin, before the first
 * navigation, so route middleware can read `loggedIn` right away.
 */
export function useUserSession() {
  const state = useState<SessionState>('knbun-session', () => null)

  return {
    user: computed(() => state.value?.user ?? null),
    loggedIn: computed(() => Boolean(state.value?.user)),
    /** Reloads the session, e.g. after logging in or verifying the email. */
    fetch: () => loadSession(() => $fetch('/api/auth/session'), state),
    /** Signs out. */
    clear: async () => {
      await $fetch('/api/auth/session', { method: 'DELETE' })
      state.value = {}
    }
  }
}
