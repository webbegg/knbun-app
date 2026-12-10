import { safeRedirect } from '#layers/auth/shared/redirect'

/** Submits a login/signup form, then refreshes the session and follows ?redirect safely. */
export function useAuthForm(endpoint: '/api/auth/login' | '/api/auth/signup') {
  const route = useRoute()
  const { fetch: refreshSession } = useUserSession()
  const pending = ref(false)
  const error = ref<string>()

  async function submit(body: Record<string, unknown>) {
    pending.value = true
    error.value = undefined
    try {
      await $fetch(endpoint, { method: 'POST', body })
      await refreshSession()
      await navigateTo(safeRedirect(route.query.redirect))
    } catch (e) {
      const err = e as { statusMessage?: string, data?: { statusMessage?: string } }
      error.value = err.data?.statusMessage ?? err.statusMessage ?? 'Something went wrong'
    } finally {
      pending.value = false
    }
  }

  return { submit, pending, error }
}
