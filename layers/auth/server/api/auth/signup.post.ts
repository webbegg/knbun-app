import { signupSchema } from '#layers/auth/shared/schemas'
import { signUp } from '#layers/auth/server/usecases/auth'
import { sendVerificationEmail } from '#layers/auth/server/usecases/verification'

export default defineApiHandler(async (event) => {
  const input = await readValidated(event, signupSchema)
  // Every well-formed attempt counts, failed ones too (they probe which emails have accounts).
  const ip = requestIp(event)
  const limiter = useRateLimiter('signup', SIGNUP_LIMIT)
  assertWithinLimit(limiter, ip, 'Too many sign-ups from your network. Try again later.')
  limiter.hit(ip)
  const user = await signUp(useAuthDeps(), input)
  // Replace, don't merge, any previous session.
  await replaceUserSession(event, { user })
  try {
    await sendVerificationEmail(useVerificationDeps(event), user.id)
  } catch (error) {
    // The account exists either way; they can ask for the email again.
    console.error('[knbun] could not send the verification email', error)
  }
  return user
})
