import { conflict, unauthorized } from '#layers/core/shared/errors'
import type { LoginInput, PublicUser, SignupInput } from '../../shared/schemas'
import type { PasswordHasher, UserRepository } from '../domain/ports'

export interface AuthDeps {
  users: UserRepository
  hasher: PasswordHasher
}

const INVALID_CREDENTIALS = 'Invalid email or password'

export async function signUp({ users, hasher }: AuthDeps, input: SignupInput): Promise<PublicUser> {
  const user = await users.create({
    id: crypto.randomUUID(),
    email: input.email,
    name: input.name,
    passwordHash: await hasher.hash(input.password)
  })
  if (!user) {
    throw conflict('An account with this email already exists')
  }
  return user
}

// Verified against when the email is unknown, so both failure paths cost one hash check.
let dummyHash: Promise<string> | undefined

export async function logIn({ users, hasher }: AuthDeps, input: LoginInput): Promise<PublicUser> {
  const found = await users.findByEmail(input.email)
  // Agents authenticate with API tokens only, so their accounts look like unknown emails here.
  const user = found?.kind === 'agent' ? undefined : found
  if (!user) {
    dummyHash ??= hasher.hash('knbun-timing-equalizer')
    await hasher.verify(await dummyHash, input.password)
    throw unauthorized(INVALID_CREDENTIALS)
  }
  if (!await hasher.verify(user.passwordHash, input.password)) {
    throw unauthorized(INVALID_CREDENTIALS)
  }
  return { id: user.id, email: user.email, name: user.name, emailVerified: user.emailVerified }
}
