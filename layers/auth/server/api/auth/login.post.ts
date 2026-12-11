import { loginSchema } from '#layers/auth/shared/schemas'
import { logIn } from '#layers/auth/server/usecases/auth'
import { DomainError } from '#layers/core/shared/errors'

export default defineApiHandler(async (event) => {
  const input = await readValidated(event, loginSchema)
  const ip = requestIp(event)
  const failures = useRateLimiter('login-failures', LOGIN_FAILURE_LIMIT)
  assertWithinLimit(failures, ip, 'Too many failed attempts. Wait a few minutes and try again.')
  try {
    const user = await logIn(useAuthDeps(), input)
    // Replace, don't merge, any previous session.
    await replaceUserSession(event, { user })
    return user
  } catch (error) {
    if (error instanceof DomainError && error.code === 'unauthorized') {
      failures.hit(ip)
    }
    throw error
  }
})
