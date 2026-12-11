import { DomainError } from '#layers/core/shared/errors'
import { sendVerificationEmail } from '#layers/auth/server/usecases/verification'

export default defineApiHandler(async (event) => {
  const userId = await requireUserId(event)
  let result: { sent: boolean }
  try {
    result = await sendVerificationEmail(useVerificationDeps(event), userId)
  } catch (error) {
    if (error instanceof DomainError) {
      throw error
    }
    console.error('[knbun] could not send the verification email', error)
    throw createError({ statusCode: 503, statusMessage: 'We couldn\'t send the email. Try again in a minute.' })
  }
  if (!result.sent) {
    // Verified meanwhile (say, in another browser): bring this session up to date.
    const session = await getUserSession(event)
    await setUserSession(event, { user: { ...session.user!, emailVerified: true } })
  }
  return result
})
