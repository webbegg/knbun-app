import { conflict, forbidden, notFound } from '#layers/core/shared/errors'
import { membershipTopic } from '#layers/core/shared/realtime'
import type { WorkspaceRepository } from '#layers/workspace/server/domain/ports'
import { DEFAULT_WORKFLOW_STATES } from '#layers/workspace/shared/domain'
import { canManageTeams, createTeamSchema, renameTeamSchema, teamMembershipRefusal } from '../../shared/teams'
import type { CreateTeamInput, RenameTeamInput, TeamSummary } from '../../shared/teams'
import type { TeamRepository } from '../domain/ports'

export interface TeamDeps {
  teams: TeamRepository
  workspaces: Pick<WorkspaceRepository, 'findMembership'>
  /** Makes someone's live-update streams reconnect with their new teams (see `membershipTopic`). */
  events: { revoke(topic: string): void }
  now?: () => number
}

const MANAGERS_ONLY = 'Only owners and admins can create and rename teams'

/** The actor's membership. Outsiders get not_found so slugs can't be probed. */
async function requireMember({ workspaces }: TeamDeps, actorId: string, slug: string) {
  const membership = await workspaces.findMembership(slug, actorId)
  if (!membership) {
    throw notFound('Workspace not found')
  }
  return { workspace: membership.workspace, actor: { id: actorId, role: membership.role } }
}

async function requireTeam({ teams }: TeamDeps, workspaceId: string, key: string) {
  const team = await teams.findByKey(workspaceId, key.toUpperCase())
  if (!team) {
    throw notFound('Team not found')
  }
  return team
}

/** Every team in the workspace, joined or not: teams are open to any member. */
export async function listTeams(deps: TeamDeps, actorId: string, slug: string): Promise<TeamSummary[]> {
  const { workspace } = await requireMember(deps, actorId, slug)
  return deps.teams.list(workspace.id)
}

/** A new team with the default statuses. Whoever creates it is its first member. */
export async function createTeam(deps: TeamDeps, actorId: string, slug: string, input: CreateTeamInput): Promise<TeamSummary> {
  const { name, key } = createTeamSchema.parse(input)
  const { workspace, actor } = await requireMember(deps, actorId, slug)
  if (!canManageTeams(actor.role)) {
    throw forbidden(MANAGERS_ONLY)
  }
  const team = { id: crypto.randomUUID(), name, key }
  if (!await deps.teams.create({ workspaceId: workspace.id, team, creatorId: actorId, states: DEFAULT_WORKFLOW_STATES })) {
    throw conflict(`Another team already uses the key ${key}`)
  }
  deps.events.revoke(membershipTopic(workspace.id, actorId))
  return requireTeam(deps, workspace.id, key)
}

export async function renameTeam(deps: TeamDeps, actorId: string, slug: string, key: string, input: RenameTeamInput): Promise<TeamSummary> {
  const { name } = renameTeamSchema.parse(input)
  const { workspace, actor } = await requireMember(deps, actorId, slug)
  const team = await requireTeam(deps, workspace.id, key)
  if (!canManageTeams(actor.role)) {
    throw forbidden(MANAGERS_ONLY)
  }
  await deps.teams.rename(team.id, name)
  return { ...team, name }
}

/** Joining on your own, or being added by an owner or admin. */
export async function addTeamMember(deps: TeamDeps, actorId: string, slug: string, key: string, userId: string): Promise<void> {
  const { workspace, actor } = await requireMember(deps, actorId, slug)
  const team = await requireTeam(deps, workspace.id, key)
  const refusal = teamMembershipRefusal(actor, userId)
  if (refusal) {
    throw forbidden(refusal)
  }
  if (team.memberIds.includes(userId)) {
    return // Already in: nothing changes, so their live updates needn't reconnect.
  }
  if (!await deps.teams.addMember(workspace.id, team.id, userId)) {
    throw notFound('Member not found')
  }
  deps.events.revoke(membershipTopic(workspace.id, userId))
}

/** Leaving on your own, or being taken off by an owner or admin. Their issues in the team become unassigned. */
export async function removeTeamMember(deps: TeamDeps, actorId: string, slug: string, key: string, userId: string): Promise<void> {
  const { workspace, actor } = await requireMember(deps, actorId, slug)
  const team = await requireTeam(deps, workspace.id, key)
  const refusal = teamMembershipRefusal(actor, userId)
  if (refusal) {
    throw forbidden(refusal)
  }
  if (!await deps.teams.removeMember(team.id, userId, actorId, (deps.now ?? Date.now)())) {
    throw notFound('Not in this team')
  }
  deps.events.revoke(membershipTopic(workspace.id, userId))
}
