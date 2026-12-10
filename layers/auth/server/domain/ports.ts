import type { PublicUser } from '../../shared/schemas'

export interface UserRecord extends PublicUser {
  passwordHash: string
}

export interface UserRepository {
  findByEmail(email: string): Promise<UserRecord | undefined>
  /** Returns undefined when the email is already taken. */
  create(user: UserRecord): Promise<PublicUser | undefined>
}

export interface PasswordHasher {
  hash(plain: string): Promise<string>
  verify(hash: string, plain: string): Promise<boolean>
}
