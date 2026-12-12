import { conflict, notFound } from '#layers/core/shared/errors'
import { DEFAULT_WORKFLOW_STATES, createWorkspaceSchema, deriveTeamKey } from '../../shared/domain'
import type { CreateWorkspaceInput } from '../../shared/domain'
import type { Workspace, WorkspaceShell } from '../../shared/types'
import type { WorkspaceRepository } from '../domain/ports'

export interface WorkspaceDeps {
  workspaces: WorkspaceRepository
}

export async function createWorkspace({ workspaces }: WorkspaceDeps, ownerId: string, input: CreateWorkspaceInput) {
  const { name, slug } = createWorkspaceSchema.parse(input)
  const workspace: Workspace = { id: crypto.randomUUID(), name, slug }
  const team = { id: crypto.randomUUID(), name, key: deriveTeamKey(name) }

  const created = await workspaces.createWithDefaults({ workspace, ownerId, team, states: DEFAULT_WORKFLOW_STATES })
  if (!created) {
    throw conflict('That workspace URL is already taken')
  }
  return { workspace, team }
}

export function listMyWorkspaces({ workspaces }: WorkspaceDeps, userId: string): Promise<Workspace[]> {
  return workspaces.listForUser(userId)
}

/** Non-members get not_found rather than forbidden so slugs cannot be probed. */
export async function getWorkspaceShell({ workspaces }: WorkspaceDeps, userId: string, slug: string): Promise<WorkspaceShell> {
  const membership = await workspaces.findMembership(slug, userId)
  if (!membership) {
    throw notFound('Workspace not found')
  }
  const [teams, members, labels, projects, milestones] = await Promise.all([
    workspaces.listTeamsWithStates(membership.workspace.id, userId),
    workspaces.listMembers(membership.workspace.id),
    workspaces.listLabels(membership.workspace.id),
    workspaces.listProjects(membership.workspace.id),
    workspaces.listMilestones(membership.workspace.id)
  ])
  return { ...membership, teams, members, labels, projects, milestones }
}
