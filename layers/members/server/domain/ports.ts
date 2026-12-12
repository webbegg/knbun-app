import { Context } from 'effect'
import type { Effectful } from '#layers/core/server/db/port'
import type { MemberRole } from '#layers/workspace/shared/domain'
import type { WorkspaceMember } from '../../shared/members'
import type { Invite, InviteRole } from '../../shared/invites'

export interface NewInvite {
  id: string
  workspaceId: string
  email: string
  role: InviteRole
  tokenHash: string
  invitedBy: string
  createdAt: number
  expiresAt: number
}

export interface InviteRecord {
  id: string
  workspace: { id: string, name: string, slug: string }
  email: string
  role: InviteRole
  invitedBy: string
  expiresAt: number
  acceptedAt: number | null
  revokedAt: number | null
}

export interface InviteRepository {
  /** Stores the invite and revokes any other pending invite to the same email in the workspace. */
  create(invite: NewInvite): Promise<void>
  /** Pending invites (not accepted, revoked or expired at `now`), newest first. */
  listPending(workspaceId: string, now: number): Promise<Invite[]>
  findByTokenHash(tokenHash: string): Promise<InviteRecord | undefined>
  /** Revokes the invite if it is still open and belongs to the workspace. Returns whether it did. */
  revoke(workspaceId: string, inviteId: string, at: number): Promise<boolean>
  /**
   * In one transaction: claims the invite for the user if it is still pending at `at`,
   * and only then adds them to the workspace (with the invite's role) and every team.
   * Existing memberships are left as they are. Returns whether the claim succeeded.
   */
  accept(inviteId: string, userId: string, at: number): Promise<boolean>
  isMemberByEmail(workspaceId: string, email: string): Promise<boolean>
  /** The account's email, whether it is a human (agents never accept invites), and whether its email is verified. */
  findUser(userId: string): Promise<{ email: string, kind: 'human' | 'agent', emailVerified: boolean } | undefined>
}

export interface MemberRepository {
  /** Everyone in the workspace, people and agents, by name. */
  list(workspaceId: string): Promise<WorkspaceMember[]>
  find(workspaceId: string, userId: string): Promise<WorkspaceMember | undefined>
  /**
   * Sets the role unless that would leave the workspace without an owner.
   * The owner count is checked in the same statement. Returns whether it changed.
   */
  setRole(workspaceId: string, userId: string, role: MemberRole): Promise<boolean>
  /**
   * In one transaction: removes the membership unless they are the last owner, and only
   * if it went, also their team memberships and their issue assignments in the workspace
   * (recorded as activity by `actorId`). Returns whether they were removed.
   */
  remove(workspaceId: string, userId: string, actorId: string, at: number): Promise<boolean>
}

/** The same ports for Effect use-cases. A database failure is a defect. */
export class Invites extends Context.Service<Invites, Effectful<InviteRepository>>()('knbun/members/Invites') {}
export class Members extends Context.Service<Members, Effectful<MemberRepository>>()('knbun/members/Members') {}
