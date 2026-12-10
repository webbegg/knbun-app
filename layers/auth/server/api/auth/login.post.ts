import { loginSchema } from '#layers/auth/shared/schemas'
import { logIn } from '#layers/auth/server/usecases/auth'

export default defineApiHandler(async (event) => {
  const input = await readValidated(event, loginSchema)
  const user = await logIn(useAuthDeps(), input)
  // Replace, don't merge, any previous session.
  await replaceUserSession(event, { user })
  return user
})
