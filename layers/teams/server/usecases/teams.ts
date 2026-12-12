import { Clock, Effect } from 'effect'
import { Conflict, Forbidden, NotFound } from '#layers/core/shared/errors'
import { LiveUpdates } from '#layers/core/server/realtime/live-updates'
import { Workspaces } from '#layers/workspace/server/domain/ports'
import { DEFAULT_WORKFLOW_STATES } from '#layers/workspace/shared/domain'
import { canManageTeams, teamMembershipRefusal } from '../../shared/teams'
import type { NewTeamInput, TeamSummary } from '../../shared/teams'
import { Teams } from '../domain/ports'

const MANAGERS_ONLY = 'Only owners and admins can create and rename teams'
const ARCHIVE_MANAGERS_ONLY = 'Only owners and admins can archive teams'

/** The actor's membership. Outsiders get not_found so slugs can't be probed. */
const requireMember = Effect.fn(function* (actorId: string, slug: string) {
  const membership = yield* (yield* Workspaces).findMembership(slug, actorId)
  if (!membership) {
    return yield* new NotFound({ message: 'Workspace not found' })
  }
  return { workspace: membership.workspace, actor: { id: actorId, role: membership.role } }
})

const requireTeam = Effect.fn(function* (workspaceId: string, key: string) {
  const team = yield* (yield* Teams).findByKey(workspaceId, key.toUpperCase())
  if (!team) {
    return yield* new NotFound({ message: 'Team not found' })
  }
  return team
})

/** An archived team is frozen until it is unarchived. */
const assertNotArchived = (team: TeamSummary) => team.archived
  ? Effect.fail(new Conflict({ message: `${team.key} is archived. Unarchive it first.` }))
  : Effect.void

/** Every team in the workspace, joined or not: teams are open to any member. */
export const listTeams = Effect.fn('teams.list')(function* (actorId: string, slug: string) {
  const { workspace } = yield* requireMember(actorId, slug)
  return yield* (yield* Teams).list(workspace.id)
})

/** A new team with the default statuses. Whoever creates it is its first member. */
export const createTeam = Effect.fn('teams.create')(function* (actorId: string, slug: string, { name, key }: NewTeamInput) {
  const { workspace, actor } = yield* requireMember(actorId, slug)
  if (!canManageTeams(actor.role)) {
    return yield* new Forbidden({ message: MANAGERS_ONLY })
  }
  const team = { id: crypto.randomUUID(), name, key }
  if (!(yield* (yield* Teams).create({ workspaceId: workspace.id, team, creatorId: actorId, states: DEFAULT_WORKFLOW_STATES }))) {
    return yield* new Conflict({ message: `Another team already uses the key ${key}` })
  }
  // The creator's live updates reconnect to include the new team.
  yield* (yield* LiveUpdates).membershipChanged(workspace.id, actorId)
  return yield* requireTeam(workspace.id, key)
})

export const renameTeam = Effect.fn('teams.rename')(function* (actorId: string, slug: string, key: string, { name }: { name: string }) {
  const { workspace, actor } = yield* requireMember(actorId, slug)
  const team = yield* requireTeam(workspace.id, key)
  if (!canManageTeams(actor.role)) {
    return yield* new Forbidden({ message: MANAGERS_ONLY })
  }
  yield* assertNotArchived(team)
  yield* (yield* Teams).rename(team.id, name)
  return { ...team, name } satisfies TeamSummary
})

/**
 * Hides the team from the sidebar and makes its issues read-only. Nothing is deleted: its
 * key, issue numbers and links stay. A workspace keeps at least one team that isn't archived.
 */
export const archiveTeam = Effect.fn('teams.archive')(function* (actorId: string, slug: string, key: string) {
  const { workspace, actor } = yield* requireMember(actorId, slug)
  const team = yield* requireTeam(workspace.id, key)
  if (!canManageTeams(actor.role)) {
    return yield* new Forbidden({ message: ARCHIVE_MANAGERS_ONLY })
  }
  const result = yield* (yield* Teams).archive(workspace.id, team.id, yield* Clock.currentTimeMillis)
  if (result === 'last') {
    return yield* new Conflict({ message: 'A workspace needs at least one team that isn\'t archived' })
  }
  if (result === 'archived') {
    yield* (yield* LiveUpdates).workspaceChanged(workspace.id, { issues: false })
  }
  return { ...team, archived: true } satisfies TeamSummary
})

export const unarchiveTeam = Effect.fn('teams.unarchive')(function* (actorId: string, slug: string, key: string) {
  const { workspace, actor } = yield* requireMember(actorId, slug)
  const team = yield* requireTeam(workspace.id, key)
  if (!canManageTeams(actor.role)) {
    return yield* new Forbidden({ message: ARCHIVE_MANAGERS_ONLY })
  }
  if (yield* (yield* Teams).unarchive(team.id)) {
    yield* (yield* LiveUpdates).workspaceChanged(workspace.id, { issues: false })
  }
  return { ...team, archived: false } satisfies TeamSummary
})

/** Joining on your own, or being added by an owner or admin. */
export const addTeamMember = Effect.fn('teams.addMember')(function* (actorId: string, slug: string, key: string, userId: string) {
  const { workspace, actor } = yield* requireMember(actorId, slug)
  const team = yield* requireTeam(workspace.id, key)
  const refusal = teamMembershipRefusal(actor, userId)
  if (refusal) {
    return yield* new Forbidden({ message: refusal })
  }
  yield* assertNotArchived(team)
  if (team.memberIds.includes(userId)) {
    return // Already in: nothing changes, so their live updates needn't reconnect.
  }
  if (!(yield* (yield* Teams).addMember(workspace.id, team.id, userId))) {
    return yield* new NotFound({ message: 'Member not found' })
  }
  yield* (yield* LiveUpdates).membershipChanged(workspace.id, userId)
})

/** Leaving on your own, or being taken off by an owner or admin. Their issues in the team become unassigned. */
export const removeTeamMember = Effect.fn('teams.removeMember')(function* (actorId: string, slug: string, key: string, userId: string) {
  const { workspace, actor } = yield* requireMember(actorId, slug)
  const team = yield* requireTeam(workspace.id, key)
  const refusal = teamMembershipRefusal(actor, userId)
  if (refusal) {
    return yield* new Forbidden({ message: refusal })
  }
  yield* assertNotArchived(team)
  if (!(yield* (yield* Teams).removeMember(team.id, userId, actorId, yield* Clock.currentTimeMillis))) {
    return yield* new NotFound({ message: 'Not in this team' })
  }
  yield* (yield* LiveUpdates).membershipChanged(workspace.id, userId)
})
