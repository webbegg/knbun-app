import type { PublicUser } from '../../shared/schemas'
import type { TokenSummary } from '../../shared/tokens'

export interface UserRecord extends PublicUser {
  passwordHash: string
  kind?: 'human' | 'agent'
}

export interface UserRepository {
  findByEmail(email: string): Promise<UserRecord | undefined>
  /** Returns undefined when the email is already taken. */
  create(user: UserRecord): Promise<PublicUser | undefined>
}

export type { TokenSummary }

export interface TokenRepository {
  create(token: { id: string, userId: string, name: string, tokenHash: string, prefix: string, createdAt: number }): Promise<void>
  /** The active (not revoked) token with this hash. */
  findActiveByHash(tokenHash: string): Promise<{ id: string, userId: string, lastUsedAt: number | null } | undefined>
  markUsed(id: string, at: number): Promise<void>
  /** Active tokens of these users, oldest first. */
  listForUsers(userIds: readonly string[]): Promise<TokenSummary[]>
  /** Revokes the token if it is active and belongs to the user. Returns whether it did. */
  revoke(id: string, userId: string, at: number): Promise<boolean>
}

export interface PasswordHasher {
  hash(plain: string): Promise<string>
  verify(hash: string, plain: string): Promise<boolean>
}
