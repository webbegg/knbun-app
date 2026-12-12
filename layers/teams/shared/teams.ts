import { z } from 'zod'
import type { MemberRole } from '#layers/workspace/shared/domain'

/** A team as the teams settings lists it: every team in the workspace, joined or not. */
export interface TeamSummary {
  id: string
  name: string
  key: string
  /** Hidden from the sidebar, its issues read-only, until unarchived. */
  archived: boolean
  memberIds: string[]
}

export const teamNameSchema = z.string().trim().min(1, 'Enter a team name').max(60)

/** The issue prefix, e.g. "ENG" in ENG-42. Letters only: issue identifiers are parsed that way. */
export const teamKeySchema = z.string().trim().toUpperCase()
  .regex(/^[A-Z]{1,5}$/, 'Use 1 to 5 letters')

export const createTeamSchema = z.object({ name: teamNameSchema, key: teamKeySchema })
export type CreateTeamInput = z.input<typeof createTeamSchema>

/** Only the name: the key is in every issue identifier, so it stays as created. */
export const renameTeamSchema = z.object({ name: teamNameSchema })
export type RenameTeamInput = z.input<typeof renameTeamSchema>

interface Actor { id: string, role: MemberRole }

/** Owners and admins create, rename, archive and unarchive teams. */
export function canManageTeams(role: MemberRole): boolean {
  return role !== 'member'
}

/**
 * Why `actor` may not add `targetId` to a team or take them off it, or null if they may.
 * Teams are open: anyone joins or leaves on their own; owners and admins move anyone.
 */
export function teamMembershipRefusal(actor: Actor, targetId: string): string | null {
  if (actor.id === targetId || canManageTeams(actor.role)) {
    return null
  }
  return 'Only owners and admins can add or remove other people'
}
