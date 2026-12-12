import { changeEmailSchema } from '#layers/auth/shared/schemas'
import { requestEmailChange } from '#layers/auth/server/usecases/verification'
import { DomainError } from '#layers/core/shared/errors'

// Mails a link to the new address; the account keeps its address until the link is used.
export default defineApiHandler(async (event) => {
  const userId = await requireUserId(event)
  const input = await readValidated(event, changeEmailSchema)
  // Count the attempt before checking the password (which is slow), so parallel guesses
  // can't all get past the limit; take it back unless the password turns out wrong.
  const release = consumeLimits(
    [[useRateLimiter('email-change-failures', EMAIL_CHANGE_FAILURES), userId]],
    'Too many wrong passwords. Wait a few minutes and try again.'
  )
  try {
    const result = await requestEmailChange(useVerificationDeps(event), userId, input)
    release()
    return result
  } catch (error) {
    if (error instanceof DomainError) {
      if (error.code !== 'forbidden') {
        release()
      }
      throw error
    }
    release()
    console.error('[knbun] could not send the email-change link', error)
    throw createError({ statusCode: 503, statusMessage: 'We couldn\'t send the email. Try again in a minute.' })
  }
})
