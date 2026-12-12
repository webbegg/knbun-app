import { Schema, SchemaGetter } from 'effect'
import type { MemberRole } from '#layers/workspace/shared/domain'
import { Team } from '#layers/workspace/shared/types'

/** A team as the teams settings lists it: every team in the workspace, joined or not. */
export const TeamSummary = Schema.Struct({
  ...Team.fields,
  /** Hidden from the sidebar, its issues read-only, until unarchived. */
  archived: Schema.Boolean,
  memberIds: Schema.mutable(Schema.Array(Schema.String))
})
export type TeamSummary = typeof TeamSummary.Type
export const TeamSummaries = Schema.mutable(Schema.Array(TeamSummary))

const TeamName = Schema.Trim.check(Schema.isMinLength(1, { message: 'Enter a team name' }), Schema.isMaxLength(60, { message: 'Use at most 60 characters' }))

/** The issue prefix, e.g. "ENG" in ENG-42. Letters only: issue identifiers are parsed that way. */
const TeamKey = Schema.Trim.pipe(
  Schema.decodeTo(Schema.String.check(Schema.isPattern(/^[A-Z]{1,5}$/, { message: 'Use 1 to 5 letters' })), {
    decode: SchemaGetter.toUpperCase(),
    encode: SchemaGetter.transform(key => key)
  })
)

export const CreateTeamPayload = Schema.Struct({ name: TeamName, key: TeamKey })
/** What a client sends to create a team. */
export type CreateTeamInput = typeof CreateTeamPayload.Encoded
/** The same, decoded: trimmed name, trimmed uppercase key. */
export type NewTeamInput = typeof CreateTeamPayload.Type

/** Only the name: the key is in every issue identifier, so it stays as created. */
export const RenameTeamPayload = Schema.Struct({ name: TeamName })
export type RenameTeamInput = typeof RenameTeamPayload.Encoded

/** The create-team form's validation. */
export const createTeamFormSchema = Schema.toStandardSchemaV1(CreateTeamPayload)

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
