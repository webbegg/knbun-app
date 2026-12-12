import { loginSchema } from '#layers/auth/shared/schemas'
import { logIn } from '#layers/auth/server/usecases/auth'
import { DomainError } from '#layers/core/shared/errors'
import { writeSession } from '#layers/auth/server/session/session'

export default defineApiHandler(async (event) => {
  const input = await readValidated(event, loginSchema)
  const ip = requestIp(event)
  // Count the attempt before checking the password (which is slow), so parallel guesses
  // can't all get past the limit; take it back unless the password turns out wrong.
  const release = consumeLimits([
    [useRateLimiter('login-failures-account', LOGIN_FAILURES_PER_ACCOUNT), `${ip} ${input.email.toLowerCase()}`],
    [useRateLimiter('login-failures-ip', LOGIN_FAILURES_PER_IP), ip]
  ], 'Too many failed attempts. Wait a few minutes and try again.')
  try {
    const user = await logIn(useAuthDeps(), input)
    release()
    // Replaces, doesn't merge, any previous session.
    await writeSession(event, useSessionSettings(), { user })
    return user
  } catch (error) {
    if (!(error instanceof DomainError && error.code === 'unauthorized')) {
      release()
    }
    throw error
  }
})
