import { verifyEmailSchema } from '#layers/auth/shared/verification'
import { verifyEmail } from '#layers/auth/server/usecases/verification'
import { readSession, writeSession } from '#layers/auth/server/session/session'

// No session needed: the link is the proof, and it may be opened in another browser.
// It never signs anyone in; it only updates the session of the account it verified.
export default defineApiHandler(async (event) => {
  const { token } = await readValidated(event, verifyEmailSchema)
  const { userId, email } = await verifyEmail(useVerificationDeps(event), token)
  const settings = useSessionSettings()
  const session = await readSession(event, settings)
  const signedIn = session.user?.id === userId
  if (signedIn) {
    await writeSession(event, settings, { user: { ...session.user!, emailVerified: true, ...email ? { email } : {} } })
  }
  // `email` only for a change, so the page can say which address the account now uses.
  return { verified: true, signedIn, ...email ? { email } : {} }
})
