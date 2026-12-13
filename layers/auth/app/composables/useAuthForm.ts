import { safeRedirect } from '#layers/auth/shared/redirect'
import type { LoginInput, SignupInput } from '#layers/auth/shared/schemas'

interface AuthForms { login: LoginInput, signup: SignupInput }

/** Submits a login/signup form, then refreshes the session and follows ?redirect safely. */
export function useAuthForm<Form extends keyof AuthForms>(form: Form) {
  const api = useApiClient()
  const route = useRoute()
  const { fetch: refreshSession } = useUserSession()
  const pending = ref(false)
  const error = ref<string>()

  async function submit(body: AuthForms[Form]) {
    pending.value = true
    error.value = undefined
    try {
      await (form === 'login' ? api.auth.login({ payload: body as LoginInput }) : api.auth.signup({ payload: body as SignupInput }))
      await refreshSession()
      await navigateTo(safeRedirect(route.query.redirect))
    } catch (e) {
      const err = e as { statusMessage?: string, data?: { statusMessage?: string } }
      error.value = err.data?.statusMessage ?? err.statusMessage ?? 'Something went wrong'
    } finally {
      pending.value = false
    }
  }

  /** A link to the other auth page that keeps the post-login target (e.g. an invite link). */
  function keepRedirect(path: '/login' | '/signup') {
    const redirect = safeRedirect(route.query.redirect)
    return redirect === '/' ? path : { path, query: { redirect } }
  }

  return { submit, pending, error, keepRedirect }
}
