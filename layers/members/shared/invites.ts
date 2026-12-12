import { Effect, Schema } from 'effect'
import { Email } from '#layers/auth/shared/schemas'

/** Invites last a week. */
export const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000
/** Prefix of the secret in an invite link, so it can't be mistaken for an API token. */
export const INVITE_PREFIX = 'knbun_inv_'

/** Owners are made, not invited: an invite grants admin or member. */
export const INVITE_ROLES = ['member', 'admin'] as const
export type InviteRole = typeof INVITE_ROLES[number]
const InviteRoleSchema = Schema.Literals(INVITE_ROLES)

export const CreateInvitePayload = Schema.Struct({
  // Same normalisation as signup and login, so the invited address matches the account.
  email: Email,
  role: InviteRoleSchema.pipe(Schema.withDecodingDefaultKey(Effect.succeed('member' as const)))
})
/** What a client sends to invite someone. */
export type CreateInviteInput = typeof CreateInvitePayload.Encoded

/** A pending invite, as owners and admins see it. The link itself is never listed. */
export const Invite = Schema.Struct({
  id: Schema.String,
  email: Schema.String,
  role: InviteRoleSchema,
  invitedBy: Schema.String,
  createdAt: Schema.Number,
  expiresAt: Schema.Number
})
export type Invite = typeof Invite.Type
export const PendingInvites = Schema.mutable(Schema.Array(Invite))

/** A new invite and its link secret, which is shown this once and stored nowhere. */
export const CreatedInvite = Schema.Struct({ invite: Invite, token: Schema.String })

/** What the invite page shows to the person holding the link. */
export const InvitePreview = Schema.Struct({
  workspace: Schema.Struct({ name: Schema.String, slug: Schema.String }),
  invitedBy: Schema.String,
  email: Schema.String,
  role: InviteRoleSchema,
  status: Schema.Literals(['pending', 'expired', 'accepted', 'revoked']),
  /** Whether the signed-in account is the one invited. */
  forYou: Schema.Boolean,
  /** Whether the signed-in account has verified its email, which accepting needs. */
  verified: Schema.Boolean,
  /** Whether the signed-in account already belongs to the workspace. */
  alreadyMember: Schema.Boolean
})
export type InvitePreview = typeof InvitePreview.Type

/** Where to go after accepting. */
export const AcceptedInvite = Schema.Struct({ slug: Schema.String })
