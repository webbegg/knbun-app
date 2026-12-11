import { conflict, forbidden, notFound } from '#layers/core/shared/errors'
import { generateSecret, hashSecret, secretPattern } from '#layers/auth/server/usecases/secrets'
import type { WorkspaceRepository } from '#layers/workspace/server/domain/ports'
import { createInviteSchema, INVITE_PREFIX, INVITE_TTL_MS } from '../../shared/invites'
import type { CreateInviteInput, Invite, InvitePreview } from '../../shared/invites'
import type { InviteRecord, InviteRepository } from '../domain/ports'

export interface InviteDeps {
  invites: InviteRepository
  workspaces: Pick<WorkspaceRepository, 'findMembership'>
  now?: () => number
}

const INVITE_PATTERN = secretPattern(INVITE_PREFIX)

/** The workspace, if the actor may invite people to it. Outsiders get not_found so slugs can't be probed. */
async function requireManager({ workspaces }: InviteDeps, actorId: string, slug: string) {
  const membership = await workspaces.findMembership(slug, actorId)
  if (!membership) {
    throw notFound('Workspace not found')
  }
  if (membership.role === 'member') {
    throw forbidden('Only workspace owners and admins can invite people')
  }
  return membership.workspace
}

/** The invite behind a link. Unknown and malformed links are the same not_found. */
async function findInvite({ invites }: InviteDeps, token: string): Promise<InviteRecord> {
  const invite = INVITE_PATTERN.test(token) ? await invites.findByTokenHash(await hashSecret(token)) : undefined
  if (!invite) {
    throw notFound('This invite link is not valid')
  }
  return invite
}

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
export async function createInvite(deps: InviteDeps, actorId: string, slug: string, input: CreateInviteInput): Promise<{ invite: Invite, token: string }> {
  const { email, role } = createInviteSchema.parse(input)
  const workspace = await requireManager(deps, actorId, slug)
  if (await deps.invites.isMemberByEmail(workspace.id, email)) {
    throw conflict(`${email} is already a member`)
  }
  const now = (deps.now ?? Date.now)()
  const token = generateSecret(INVITE_PREFIX)
  const id = crypto.randomUUID()
  await deps.invites.create({
    id, workspaceId: workspace.id, email, role, tokenHash: await hashSecret(token), invitedBy: actorId, createdAt: now, expiresAt: now + INVITE_TTL_MS
  })
  const [invite] = (await deps.invites.listPending(workspace.id, now)).filter(i => i.id === id)
  return { invite: invite!, token }
}

export async function listInvites(deps: InviteDeps, actorId: string, slug: string): Promise<Invite[]> {
  const workspace = await requireManager(deps, actorId, slug)
  return deps.invites.listPending(workspace.id, (deps.now ?? Date.now)())
}

export async function revokeInvite(deps: InviteDeps, actorId: string, slug: string, inviteId: string): Promise<void> {
  const workspace = await requireManager(deps, actorId, slug)
  if (!await deps.invites.revoke(workspace.id, inviteId, (deps.now ?? Date.now)())) {
    throw notFound('Invite not found')
  }
}

/** What the invite page shows. Any signed-in person holding the link may look. */
export async function previewInvite(deps: InviteDeps, userId: string, token: string): Promise<InvitePreview> {
  const invite = await findInvite(deps, token)
  const user = await deps.invites.findUser(userId)
  const alreadyMember = (await deps.workspaces.findMembership(invite.workspace.slug, userId)) !== undefined
  return {
    workspace: { name: invite.workspace.name, slug: invite.workspace.slug },
    invitedBy: invite.invitedBy,
    email: invite.email,
    role: invite.role,
    status: statusOf(invite, (deps.now ?? Date.now)()),
    forYou: user?.kind === 'human' && user.email === invite.email,
    verified: user?.emailVerified ?? false,
    alreadyMember
  }
}

/** Joins the invite's workspace and all its teams. Returns where to go next. */
export async function acceptInvite(deps: InviteDeps, userId: string, token: string): Promise<{ slug: string }> {
  const invite = await findInvite(deps, token)
  const user = await deps.invites.findUser(userId)
  if (user?.kind !== 'human' || user.email !== invite.email) {
    throw forbidden(`This invite is for ${invite.email}. Log in with that email to accept it.`)
  }
  // Signing up with the invited address proves nothing on its own: they must own it.
  if (!user.emailVerified) {
    throw forbidden(`Verify your email address first: we sent a link to ${invite.email}.`)
  }
  const slug = invite.workspace.slug
  const now = (deps.now ?? Date.now)()

  switch (statusOf(invite, now)) {
    case 'accepted':
      // Following the link again is harmless for someone who is in; anyone else is told it's used.
      if (await deps.workspaces.findMembership(slug, userId)) {
        return { slug }
      }
      throw conflict('This invite has already been used')
    case 'revoked':
      throw conflict('This invite was revoked. Ask for a new one.')
    case 'expired':
      throw conflict('This invite has expired. Ask for a new one.')
  }

  if (!await deps.invites.accept(invite.id, userId, now)) {
    // Lost the claim: usually to this person's own double submit, which already let them in.
    if (await deps.workspaces.findMembership(slug, userId)) {
      return { slug }
    }
    throw conflict('This invite has already been used')
  }
  return { slug }
}
