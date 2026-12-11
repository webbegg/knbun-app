import type { PublicUser } from '../../shared/schemas'
import type { TokenSummary } from '../../shared/tokens'

export interface NewUser {
  id: string
  email: string
  name: string
  passwordHash: string
  kind?: 'human' | 'agent'
}

export interface UserRecord extends PublicUser {
  passwordHash: string
  kind: 'human' | 'agent'
}

export interface UserRepository {
  findByEmail(email: string): Promise<UserRecord | undefined>
  findById(id: string): Promise<UserRecord | undefined>
  /** Returns undefined when the email is already taken. New accounts start unverified. */
  create(user: NewUser): Promise<PublicUser | undefined>
}

export interface EmailVerificationRepository {
  /**
   * Creates the link unless the account had one within `cooldownMs`, or `perDay` in the
   * last 24 hours. Atomic, so simultaneous requests can't get past the limits.
   */
  create(
    link: { id: string, userId: string, email: string, tokenHash: string, createdAt: number, expiresAt: number },
    limits: { cooldownMs: number, perDay: number }
  ): Promise<boolean>
  /** Takes back a link whose email never went out. */
  delete(id: string): Promise<void>
  findByHash(tokenHash: string): Promise<{ id: string, userId: string, email: string, expiresAt: number, usedAt: number | null } | undefined>
  /** How many links the account got since `since`, and when the latest was made. */
  recent(userId: string, since: number): Promise<{ count: number, last: number | undefined }>
  /**
   * Uses the link and verifies its account, in one transaction. False when the link
   * was already used or the account no longer has the address it was sent to.
   */
  consume(id: string, at: number): Promise<boolean>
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
