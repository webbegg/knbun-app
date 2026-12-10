import { signupSchema } from '#layers/auth/shared/schemas'
import { signUp } from '#layers/auth/server/usecases/auth'

export default defineApiHandler(async (event) => {
  const input = await readValidated(event, signupSchema)
  const user = await signUp(useAuthDeps(), input)
  await setUserSession(event, { user })
  return user
})
