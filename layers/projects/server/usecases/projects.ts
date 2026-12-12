import { conflict, forbidden, invalid, notFound } from '#layers/core/shared/errors'
import type { WorkspaceEvents } from '#layers/core/shared/realtime'
import type { WorkspaceRepository } from '#layers/workspace/server/domain/ports'
import { canDeleteProjects, createProjectSchema, editProjectUpdateSchema, projectUpdateSchema, PROJECTS_PER_WORKSPACE_MAX, updateProjectSchema, UPDATES_PER_PROJECT_MAX } from '../../shared/projects'
import type { CreateProjectInput, EditProjectUpdateInput, ProjectSummary, ProjectUpdate, ProjectUpdateInput, UpdateProjectInput } from '../../shared/projects'
import type { ProjectRepository, ProjectUpdateRepository } from '../domain/ports'

export interface ProjectDeps {
  projects: ProjectRepository
  updates: ProjectUpdateRepository
  workspaces: Pick<WorkspaceRepository, 'findMembership' | 'listMembers' | 'listTeamsWithStates'>
  /** Tells members' open apps that the projects changed. */
  events: WorkspaceEvents
  /** Defaults to PROJECTS_PER_WORKSPACE_MAX. */
  maxProjects?: number
  /** Defaults to UPDATES_PER_PROJECT_MAX. */
  maxUpdates?: number
  /** Epoch ms; defaults to Date.now. */
  now?: () => number
}

/** The actor's membership and the teams they are in. Outsiders get not_found so slugs can't be probed. */
async function requireMember({ workspaces }: ProjectDeps, actorId: string, slug: string) {
  const membership = await workspaces.findMembership(slug, actorId)
  if (!membership) {
    throw notFound('Workspace not found')
  }
  const teamIds = (await workspaces.listTeamsWithStates(membership.workspace.id, actorId)).map(team => team.id)
  return { ...membership, teamIds }
}

async function requireProject({ projects }: ProjectDeps, workspaceId: string, id: string, teamIds: string[]) {
  const project = await projects.find(workspaceId, id, teamIds)
  if (!project) {
    throw notFound('Project not found')
  }
  return project
}

/** The lead must be a member of the workspace. */
async function assertLead({ workspaces }: ProjectDeps, workspaceId: string, leadId: string | null | undefined) {
  if (leadId && !(await workspaces.listMembers(workspaceId)).some(member => member.id === leadId)) {
    throw invalid('The lead must be a member of this workspace')
  }
}

const taken = (name: string) => conflict(`There is already a project called "${name}"`)

export async function listProjects(deps: ProjectDeps, actorId: string, slug: string): Promise<ProjectSummary[]> {
  const { workspace, teamIds } = await requireMember(deps, actorId, slug)
  return deps.projects.list(workspace.id, teamIds)
}

export async function getProject(deps: ProjectDeps, actorId: string, slug: string, id: string): Promise<ProjectSummary> {
  const { workspace, teamIds } = await requireMember(deps, actorId, slug)
  return requireProject(deps, workspace.id, id, teamIds)
}

export async function createProject(deps: ProjectDeps, actorId: string, slug: string, input: CreateProjectInput): Promise<ProjectSummary> {
  const data = createProjectSchema.parse(input)
  const { workspace, teamIds } = await requireMember(deps, actorId, slug)
  await assertLead(deps, workspace.id, data.leadId)
  // Every member's app loads them all, so keep the list bounded.
  const max = deps.maxProjects ?? PROJECTS_PER_WORKSPACE_MAX
  const project = {
    id: crypto.randomUUID(),
    name: data.name,
    description: data.description ?? '',
    status: data.status,
    leadId: data.leadId ?? null,
    targetDate: data.targetDate ?? null
  }
  const result = await deps.projects.create(workspace.id, project, max)
  if (result === 'full') {
    throw invalid(`A workspace can have up to ${max} projects. Delete some you no longer need first.`)
  }
  if (result === 'taken') {
    throw taken(project.name)
  }
  deps.events.publish(workspace.id, { issues: false })
  return requireProject(deps, workspace.id, project.id, teamIds)
}

export async function updateProject(deps: ProjectDeps, actorId: string, slug: string, id: string, input: UpdateProjectInput): Promise<ProjectSummary> {
  const patch = updateProjectSchema.parse(input)
  const { workspace, teamIds } = await requireMember(deps, actorId, slug)
  const project = await requireProject(deps, workspace.id, id, teamIds)
  await assertLead(deps, workspace.id, patch.leadId)
  if (!await deps.projects.update(project.id, patch)) {
    throw taken(patch.name ?? project.name)
  }
  deps.events.publish(workspace.id, { issues: false })
  return requireProject(deps, workspace.id, project.id, teamIds)
}

/** Takes every issue out of it too, so only owners and admins may. */
export async function deleteProject(deps: ProjectDeps, actorId: string, slug: string, id: string): Promise<void> {
  const { workspace, role, teamIds } = await requireMember(deps, actorId, slug)
  const project = await requireProject(deps, workspace.id, id, teamIds)
  if (!canDeleteProjects(role)) {
    throw forbidden('Only owners and admins can delete projects')
  }
  await deps.projects.delete(project.id)
  deps.events.publish(workspace.id, { issues: true })
}

/** A project's updates, newest first. */
export async function listProjectUpdates(deps: ProjectDeps, actorId: string, slug: string, projectId: string): Promise<ProjectUpdate[]> {
  const { workspace, teamIds } = await requireMember(deps, actorId, slug)
  const project = await requireProject(deps, workspace.id, projectId, teamIds)
  return deps.updates.list(project.id)
}

/** Any member may post; the newest update is the project's health. */
export async function postProjectUpdate(deps: ProjectDeps, actorId: string, slug: string, projectId: string, input: ProjectUpdateInput): Promise<ProjectUpdate> {
  const { health, body } = projectUpdateSchema.parse(input)
  const { workspace, teamIds } = await requireMember(deps, actorId, slug)
  const project = await requireProject(deps, workspace.id, projectId, teamIds)
  const update: ProjectUpdate = {
    id: crypto.randomUUID(),
    projectId: project.id,
    authorId: actorId,
    health,
    body,
    createdAt: (deps.now ?? Date.now)(),
    editedAt: null
  }
  const max = deps.maxUpdates ?? UPDATES_PER_PROJECT_MAX
  if (!await deps.updates.create(update, max)) {
    throw invalid(`A project can have up to ${max} updates. Delete old ones first.`)
  }
  deps.events.publish(workspace.id, { issues: false })
  return update
}

async function requireOwnUpdate(deps: ProjectDeps, actorId: string, slug: string, projectId: string, updateId: string) {
  const { workspace, teamIds } = await requireMember(deps, actorId, slug)
  const project = await requireProject(deps, workspace.id, projectId, teamIds)
  const update = await deps.updates.find(project.id, updateId)
  if (!update) {
    throw notFound('Update not found')
  }
  if (update.authorId !== actorId) {
    throw forbidden('Only the author can change this update')
  }
  return { workspace, update }
}

export async function editProjectUpdate(deps: ProjectDeps, actorId: string, slug: string, projectId: string, updateId: string, input: EditProjectUpdateInput): Promise<ProjectUpdate> {
  const patch = editProjectUpdateSchema.parse(input)
  const { workspace, update } = await requireOwnUpdate(deps, actorId, slug, projectId, updateId)
  const edited = await deps.updates.edit(update.id, actorId, { ...patch, editedAt: (deps.now ?? Date.now)() })
  if (!edited) {
    throw notFound('Update not found')
  }
  deps.events.publish(workspace.id, { issues: false })
  return edited
}

export async function deleteProjectUpdate(deps: ProjectDeps, actorId: string, slug: string, projectId: string, updateId: string): Promise<void> {
  const { workspace, update } = await requireOwnUpdate(deps, actorId, slug, projectId, updateId)
  if (!await deps.updates.delete(update.id, actorId)) {
    throw notFound('Update not found')
  }
  deps.events.publish(workspace.id, { issues: false })
}
