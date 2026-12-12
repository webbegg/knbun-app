import { Clock, Effect } from 'effect'
import { Conflict, Forbidden, NotFound } from '#layers/core/shared/errors'
import { generateSecret, hashSecret, secretPattern } from '#layers/auth/server/domain/secrets'
import { Workspaces } from '#layers/workspace/server/domain/ports'
import { INVITE_PREFIX, INVITE_TTL_MS } from '../../shared/invites'
import type { InvitePreview, InviteRole } from '../../shared/invites'
import { Invites } from '../domain/ports'
import type { InviteRecord } from '../domain/ports'

const INVITE_PATTERN = secretPattern(INVITE_PREFIX)

const hash = (secret: string) => Effect.promise(() => hashSecret(secret))

/** The workspace, if the actor may invite people to it. Outsiders get not_found so slugs can't be probed. */
const requireManager = Effect.fn(function* (actorId: string, slug: string) {
  const membership = yield* (yield* Workspaces).findMembership(slug, actorId)
  if (!membership) {
    return yield* new NotFound({ message: 'Workspace not found' })
  }
  if (membership.role === 'member') {
    return yield* new Forbidden({ message: 'Only workspace owners and admins can invite people' })
  }
  return membership.workspace
})

/** The invite behind a link. Unknown and malformed links are the same not_found. */
const findInvite = Effect.fn(function* (token: string) {
  const invite = INVITE_PATTERN.test(token) ? yield* (yield* Invites).findByTokenHash(yield* hash(token)) : undefined
  if (!invite) {
    return yield* new NotFound({ message: 'This invite link is not valid' })
  }
  return invite
})

function statusOf(invite: InviteRecord, now: number): InvitePreview['status'] {
  if (invite.acceptedAt !== null) {
    return 'accepted'
  }
  if (invite.revokedAt !== null) {
    return 'revoked'
  }
  return invite.expiresAt <= now ? 'expired' : 'pending'
}

/** Creates an invite link for one email. The secret is in the result and nowhere else. */
export const createInvite = Effect.fn('invites.create')(function* (actorId: string, slug: string, { email, role }: { email: string, role: InviteRole }) {
  const workspace = yield* requireManager(actorId, slug)
  const invites = yield* Invites
  if (yield* invites.isMemberByEmail(workspace.id, email)) {
    return yield* new Conflict({ message: `${email} is already a member` })
  }
  const now = yield* Clock.currentTimeMillis
  const token = generateSecret(INVITE_PREFIX)
  const id = crypto.randomUUID()
  yield* invites.create({
    id, workspaceId: workspace.id, email, role, tokenHash: yield* hash(token), invitedBy: actorId, createdAt: now, expiresAt: now + INVITE_TTL_MS
  })
  const [invite] = (yield* invites.listPending(workspace.id, now)).filter(i => i.id === id)
  return { invite: invite!, token }
})

export const listInvites = Effect.fn('invites.list')(function* (actorId: string, slug: string) {
  const workspace = yield* requireManager(actorId, slug)
  return yield* (yield* Invites).listPending(workspace.id, yield* Clock.currentTimeMillis)
})

export const revokeInvite = Effect.fn('invites.revoke')(function* (actorId: string, slug: string, inviteId: string) {
  const workspace = yield* requireManager(actorId, slug)
  if (!(yield* (yield* Invites).revoke(workspace.id, inviteId, yield* Clock.currentTimeMillis))) {
    return yield* new NotFound({ message: 'Invite not found' })
  }
})

/** What the invite page shows. Any signed-in person holding the link may look. */
export const previewInvite = Effect.fn('invites.preview')(function* (userId: string, token: string) {
  const invite = yield* findInvite(token)
  const user = yield* (yield* Invites).findUser(userId)
  const alreadyMember = (yield* (yield* Workspaces).findMembership(invite.workspace.slug, userId)) !== undefined
  return {
    workspace: { name: invite.workspace.name, slug: invite.workspace.slug },
    invitedBy: invite.invitedBy,
    email: invite.email,
    role: invite.role,
    status: statusOf(invite, yield* Clock.currentTimeMillis),
    forYou: user?.kind === 'human' && user.email === invite.email,
    verified: user?.emailVerified ?? false,
    alreadyMember
  } satisfies InvitePreview
})

/** Joins the invite's workspace and all its teams. Returns where to go next. */
export const acceptInvite = Effect.fn('invites.accept')(function* (userId: string, token: string) {
  const invite = yield* findInvite(token)
  const invites = yield* Invites
  const workspaces = yield* Workspaces
  const user = yield* invites.findUser(userId)
  if (user?.kind !== 'human' || user.email !== invite.email) {
    return yield* new Forbidden({ message: `This invite is for ${invite.email}. Log in with that email to accept it.` })
  }
  // Signing up with the invited address proves nothing on its own: they must own it.
  if (!user.emailVerified) {
    return yield* new Forbidden({ message: `Verify your email address first: we sent a link to ${invite.email}.` })
  }
  const slug = invite.workspace.slug
  const now = yield* Clock.currentTimeMillis
  const isIn = Effect.map(workspaces.findMembership(slug, userId), membership => membership !== undefined)

  switch (statusOf(invite, now)) {
    case 'accepted':
      // Following the link again is harmless for someone who is in; anyone else is told it's used.
      if (yield* isIn) {
        return { slug }
      }
      return yield* new Conflict({ message: 'This invite has already been used' })
    case 'revoked':
      return yield* new Conflict({ message: 'This invite was revoked. Ask for a new one.' })
    case 'expired':
      return yield* new Conflict({ message: 'This invite has expired. Ask for a new one.' })
  }

  if (!(yield* invites.accept(invite.id, userId, now))) {
    // Lost the claim: usually to this person's own double submit, which already let them in.
    if (yield* isIn) {
      return { slug }
    }
    return yield* new Conflict({ message: 'This invite has already been used' })
  }
  return { slug }
})
