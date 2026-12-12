import { Effect } from 'effect'
import { Conflict, Unauthorized } from '#layers/core/shared/errors'
import type { LoginInput, PublicUser, SignupInput } from '../../shared/schemas'
import { Users } from '../domain/ports'
import { PasswordHasher } from '../session/hasher'

const INVALID_CREDENTIALS = 'Invalid email or password'

export const signUp = Effect.fn('auth.signUp')(function* (input: SignupInput) {
  const users = yield* Users
  const hasher = yield* PasswordHasher
  const user = yield* users.create({
    id: crypto.randomUUID(),
    email: input.email,
    name: input.name,
    passwordHash: yield* hasher.hash(input.password)
  })
  if (!user) {
    return yield* new Conflict({ message: 'An account with this email already exists' })
  }
  return user
})

// Verified against when the email is unknown, so both failure paths cost one hash check.
let dummyHash: string | undefined

export const logIn = Effect.fn('auth.logIn')(function* (input: LoginInput) {
  const users = yield* Users
  const hasher = yield* PasswordHasher
  const found = yield* users.findByEmail(input.email)
  // Agents authenticate with API tokens only, so their accounts look like unknown emails here.
  const user = found?.kind === 'agent' ? undefined : found
  if (!user) {
    dummyHash ??= yield* hasher.hash('knbun-timing-equalizer')
    yield* hasher.verify(dummyHash, input.password)
    return yield* new Unauthorized({ message: INVALID_CREDENTIALS })
  }
  if (!(yield* hasher.verify(user.passwordHash, input.password))) {
    return yield* new Unauthorized({ message: INVALID_CREDENTIALS })
  }
  return { id: user.id, email: user.email, name: user.name, emailVerified: user.emailVerified } satisfies PublicUser
})
