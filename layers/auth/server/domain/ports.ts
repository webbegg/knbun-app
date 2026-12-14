import { Context } from 'effect'
import type { Effect } from 'effect'
import type { PublicUser } from '../../shared/schemas'
import type { TokenSummary } from '../../shared/tokens'

export interface NewUser {
  id: string
  email: string
  name: string
  passwordHash: string
  kind?: 'human' | 'agent'
  /** Set only for accounts that start verified (the dev account); signups start unverified. */
  emailVerifiedAt?: Date
}

export interface UserRecord extends PublicUser {
  passwordHash: string
  kind: 'human' | 'agent'
}

export interface UserRepository {
  findByEmail(email: string): Promise<UserRecord | undefined>
  findById(id: string): Promise<UserRecord | undefined>
  /** Returns undefined when the email is already taken. New accounts start unverified unless `emailVerifiedAt` is given. */
  create(user: NewUser): Promise<PublicUser | undefined>
}

export type LinkPurpose = 'verify' | 'change'

export interface EmailVerificationLink {
  id: string
  userId: string
  purpose: LinkPurpose
  email: string
  expiresAt: number
  usedAt: number | null
}

export interface EmailVerificationRepository {
  /**
   * Creates the link unless the account had one within `cooldownMs`, or `perDay` in the
   * last 24 hours. Atomic, so simultaneous requests can't get past the limits.
   */
  create(
    link: { id: string, userId: string, purpose?: LinkPurpose, email: string, tokenHash: string, createdAt: number, expiresAt: number },
    limits: { cooldownMs: number, perDay: number }
  ): Promise<boolean>
  /** Takes back a link whose email never went out. */
  delete(id: string): Promise<void>
  findByHash(tokenHash: string): Promise<EmailVerificationLink | undefined>
  /** Retires the account's unused 'change' links other than `exceptId`, so only the latest request works. */
  retireChanges(userId: string, exceptId: string, at: number): Promise<void>
  /** How many links the account got since `since`, and when the latest was made. */
  recent(userId: string, since: number): Promise<{ count: number, last: number | undefined }>
  /**
   * Uses the link and verifies its account, in one transaction. False when the link
   * was already used or the account no longer has the address it was sent to.
   */
  consume(id: string, at: number): Promise<boolean>
  /**
   * Uses an unused, unexpired 'change' link: moves its account to the link's address,
   * verified, and retires every other unused link of the account, in one transaction.
   * Returns the address it had, 'taken' when another account has the new one, or false
   * when the link can't be used.
   */
  applyChange(id: string, at: number): Promise<{ previousEmail: string } | 'taken' | false>
}

export type { TokenSummary }

export interface TokenRepository {
  create(token: { id: string, userId: string, name: string, tokenHash: string, prefix: string, createdAt: number, sessionId?: string, expiresAt?: number }): Promise<void>
  /** The active (not revoked) token with this hash, expired or not. */
  findActiveByHash(tokenHash: string): Promise<{ id: string, userId: string, lastUsedAt: number | null, sessionId: string | null, expiresAt: number | null } | undefined>
  markUsed(id: string, at: number): Promise<void>
  /** Active regular (not session) tokens of these users, oldest first. */
  listForUsers(userIds: readonly string[]): Promise<TokenSummary[]>
  /** Revokes every active token bound to the session. */
  revokeForSession(sessionId: string, at: number): Promise<void>
  /** Revokes the token if it is active and belongs to the user. Returns whether it did. */
  revoke(id: string, userId: string, at: number): Promise<boolean>
}

/** A Promise port, as an Effect service: each method an Effect that never fails (a failed query is a defect). */
type AsEffects<T> = { readonly [K in keyof T]: T[K] extends (...args: infer A) => Promise<infer R> ? (...args: A) => Effect.Effect<R> : never }

/** Accounts: the Effect face of `UserRepository`. */
export class Users extends Context.Service<Users, AsEffects<UserRepository>>()('knbun/auth/Users') {}

/** API tokens: the Effect face of `TokenRepository`. */
export class Tokens extends Context.Service<Tokens, AsEffects<TokenRepository>>()('knbun/auth/Tokens') {}

/** Verification and email-change links: the Effect face of `EmailVerificationRepository`. */
export class EmailVerifications extends Context.Service<EmailVerifications, AsEffects<EmailVerificationRepository>>()('knbun/auth/EmailVerifications') {}
