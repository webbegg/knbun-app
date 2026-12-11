import { z } from 'zod'

/** Invites last a week. */
export const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000
/** Prefix of the secret in an invite link, so it can't be mistaken for an API token. */
export const INVITE_PREFIX = 'knbun_inv_'

/** Owners are made, not invited: an invite grants admin or member. */
export const INVITE_ROLES = ['member', 'admin'] as const
export type InviteRole = typeof INVITE_ROLES[number]

export const createInviteSchema = z.object({
  // Same normalisation as signup and login, so the invited address matches the account.
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
  role: z.enum(INVITE_ROLES).default('member')
})

export type CreateInviteInput = z.input<typeof createInviteSchema>

/** A pending invite, as owners and admins see it. The link itself is never listed. */
export interface Invite {
  id: string
  email: string
  role: InviteRole
  invitedBy: string
  createdAt: number
  expiresAt: number
}

/** What the invite page shows to the person holding the link. */
export interface InvitePreview {
  workspace: { name: string, slug: string }
  invitedBy: string
  email: string
  role: InviteRole
  status: 'pending' | 'expired' | 'accepted' | 'revoked'
  /** Whether the signed-in account is the one invited. */
  forYou: boolean
  /** Whether the signed-in account has verified its email, which accepting needs. */
  verified: boolean
  /** Whether the signed-in account already belongs to the workspace. */
  alreadyMember: boolean
}
