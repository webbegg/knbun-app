import { signupSchema } from '#layers/auth/shared/schemas'
import { signUp } from '#layers/auth/server/usecases/auth'
import { sendVerificationEmail } from '#layers/auth/server/usecases/verification'
import { writeSession } from '#layers/auth/server/session/session'

export default defineApiHandler(async (event) => {
  const input = await readValidated(event, signupSchema)
  // Every well-formed attempt counts, failed ones too (they probe which emails have accounts).
  consumeLimits([[useRateLimiter('signup', SIGNUP_LIMIT), requestIp(event)]], 'Too many sign-ups from your network. Try again later.')
  const user = await signUp(useAuthDeps(), input)
  // Replaces, doesn't merge, any previous session.
  await writeSession(event, useSessionSettings(), { user })
  try {
    await sendVerificationEmail(useVerificationDeps(event), user.id)
  } catch (error) {
    // The account exists either way; they can ask for the email again.
    console.error('[knbun] could not send the verification email', error)
  }
  return user
})
