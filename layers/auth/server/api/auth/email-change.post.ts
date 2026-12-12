import { changeEmailSchema } from '#layers/auth/shared/schemas'
import { requestEmailChange } from '#layers/auth/server/usecases/verification'
import { DomainError } from '#layers/core/shared/errors'

// Mails a link to the new address; the account keeps its address until the link is used.
export default defineApiHandler(async (event) => {
  const userId = await requireUserId(event)
  const input = await readValidated(event, changeEmailSchema)
  // Count the attempt before checking the password (which is slow), so parallel guesses
  // can't all get past the limit. Only a sent link takes it back: refusals count too, so
  // "that address is taken" can't be used to look up many addresses.
  const release = consumeLimits(
    [[useRateLimiter('email-change-failures', EMAIL_CHANGE_FAILURES), userId]],
    'Too many attempts. Wait a few minutes and try again.'
  )
  try {
    const result = await requestEmailChange(useVerificationDeps(event), userId, input)
    release()
    return result
  } catch (error) {
    if (error instanceof DomainError) {
      throw error
    }
    // The mail provider failed: not the person's doing.
    release()
    console.error('[knbun] could not send the email-change link', error)
    throw createError({ statusCode: 503, statusMessage: 'We couldn\'t send the email. Try again in a minute.' })
  }
})
