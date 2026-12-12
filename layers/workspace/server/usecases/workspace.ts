import { Effect } from 'effect'
import { Conflict, NotFound } from '#layers/core/shared/errors'
import { DEFAULT_WORKFLOW_STATES, deriveTeamKey } from '../../shared/domain'
import type { NewWorkspaceInput } from '../../shared/domain'
import type { CreatedWorkspace, Workspace, WorkspaceShell } from '../../shared/types'
import { Workspaces } from '../domain/ports'

/** A workspace with its owner, a first team named after it and that team's default states. */
export const createWorkspace = Effect.fn('workspace.create')(function* (ownerId: string, { name, slug }: NewWorkspaceInput) {
  const workspaces = yield* Workspaces
  const workspace: Workspace = { id: crypto.randomUUID(), name, slug }
  const team = { id: crypto.randomUUID(), name, key: deriveTeamKey(name) }

  const created = yield* workspaces.createWithDefaults({ workspace, ownerId, team, states: DEFAULT_WORKFLOW_STATES })
  if (!created) {
    return yield* new Conflict({ message: 'That workspace URL is already taken' })
  }
  return { workspace, team } satisfies CreatedWorkspace
})

export const listMyWorkspaces = Effect.fn('workspace.listMine')(function* (userId: string) {
  const workspaces = yield* Workspaces
  return yield* workspaces.listForUser(userId)
})

/** Non-members get not_found rather than forbidden so slugs cannot be probed. */
export const getWorkspaceShell = Effect.fn('workspace.shell')(function* (userId: string, slug: string) {
  const workspaces = yield* Workspaces
  const membership = yield* workspaces.findMembership(slug, userId)
  if (!membership) {
    return yield* new NotFound({ message: 'Workspace not found' })
  }
  const id = membership.workspace.id
  const [teams, members, labels, projects, milestones] = yield* Effect.all([
    workspaces.listTeamsWithStates(id, userId),
    workspaces.listMembers(id),
    workspaces.listLabels(id),
    workspaces.listProjects(id),
    workspaces.listMilestones(id)
  ], { concurrency: 'unbounded' })
  return { ...membership, teams, members, labels, projects, milestones } satisfies WorkspaceShell
})
