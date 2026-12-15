import { Cause, Clock, Effect } from 'effect'
import { Conflict, Forbidden, Invalid, NotFound } from '#layers/core/shared/errors'
import { LiveUpdates } from '#layers/core/server/realtime/live-updates'
import { Workspaces } from '#layers/workspace/server/domain/ports'
import type { Milestone } from '#layers/workspace/shared/types'
import { canDeleteProjects } from '../../shared/projects'
import type { MilestoneChanges, NewMilestoneInput, NewProjectInput, ProjectChanges, ProjectUpdate, ProjectUpdatePatch } from '../../shared/projects'
import { ProjectHooks, ProjectMilestones, Projects, ProjectUpdates } from '../domain/ports'

/** The actor's membership and the teams they are in. Outsiders get not_found so slugs can't be probed. */
const requireMember = Effect.fn(function* (actorId: string, slug: string) {
  const workspaces = yield* Workspaces
  const membership = yield* workspaces.findMembership(slug, actorId)
  if (!membership) {
    return yield* new NotFound({ message: 'Workspace not found' })
  }
  const teamIds = (yield* workspaces.listTeamsWithStates(membership.workspace.id, actorId)).map(team => team.id)
  return { ...membership, teamIds }
})

const requireProject = Effect.fn(function* (workspaceId: string, id: string, teamIds: string[]) {
  const project = yield* (yield* Projects).find(workspaceId, id, teamIds)
  if (!project) {
    return yield* new NotFound({ message: 'Project not found' })
  }
  return project
})

/** The member, and the project they asked for. */
const requireMemberProject = Effect.fn(function* (actorId: string, slug: string, projectId: string) {
  const member = yield* requireMember(actorId, slug)
  const project = yield* requireProject(member.workspace.id, projectId, member.teamIds)
  return { ...member, project }
})

/** The lead must be a member of the workspace. */
const assertLead = Effect.fn(function* (workspaceId: string, leadId: string | null | undefined) {
  if (leadId && !(yield* (yield* Workspaces).listMembers(workspaceId)).some(member => member.id === leadId)) {
    return yield* new Invalid({ message: 'The lead must be a member of this workspace' })
  }
})

/** Tells members' open apps that the projects changed (and their issues, if `issues`). */
const announce = (workspaceId: string, issues = false) => Effect.flatMap(LiveUpdates, live => live.workspaceChanged(workspaceId, { issues }))

const taken = (name: string) => new Conflict({ message: `There is already a project called "${name}"` })

export const listProjects = Effect.fn('projects.list')(function* (actorId: string, slug: string) {
  const { workspace, teamIds } = yield* requireMember(actorId, slug)
  return yield* (yield* Projects).list(workspace.id, teamIds)
})

export const getProject = Effect.fn('projects.get')(function* (actorId: string, slug: string, id: string) {
  return (yield* requireMemberProject(actorId, slug, id)).project
})

/** Any member may. `max` caps the workspace's projects: every member's app loads them all. */
export const createProject = Effect.fn('projects.create')(function* (actorId: string, slug: string, data: NewProjectInput, max: number) {
  const { workspace, teamIds } = yield* requireMember(actorId, slug)
  yield* assertLead(workspace.id, data.leadId)
  const project = {
    id: crypto.randomUUID(),
    name: data.name,
    description: data.description ?? '',
    status: data.status,
    leadId: data.leadId ?? null,
    targetDate: data.targetDate ?? null
  }
  const result = yield* (yield* Projects).create(workspace.id, project, max)
  if (result === 'full') {
    return yield* new Invalid({ message: `A workspace can have up to ${max} projects. Delete some you no longer need first.` })
  }
  if (result === 'taken') {
    return yield* taken(project.name)
  }
  yield* announce(workspace.id)
  const created = yield* requireProject(workspace.id, project.id, teamIds)
  // Others (resurfacing, M4 S11) hear of it after the write: a hook never fails or blocks it,
  // so it is forked (detached), whatever the provider does with it. It starts at once and runs
  // until its first wait, so a provider that registers its work first has done so when the write
  // answers (tests need no sleep, R3-001).
  yield* Effect.forkDetach((yield* ProjectHooks).onCreated({ ...created, workspaceId: workspace.id }).pipe(
    Effect.catchCause(cause => Cause.hasInterruptsOnly(cause) ? Effect.interrupt : Effect.logWarning(`[projects] the creation hook of ${created.id} failed`, cause))
  ), { startImmediately: true })
  return created
})

export const updateProject = Effect.fn('projects.update')(function* (actorId: string, slug: string, id: string, patch: ProjectChanges) {
  const { workspace, teamIds, project } = yield* requireMemberProject(actorId, slug, id)
  yield* assertLead(workspace.id, patch.leadId)
  if (!(yield* (yield* Projects).update(project.id, patch))) {
    return yield* taken(patch.name ?? project.name)
  }
  yield* announce(workspace.id)
  return yield* requireProject(workspace.id, project.id, teamIds)
})

/** Takes every issue out of it too, so only owners and admins may. */
export const deleteProject = Effect.fn('projects.delete')(function* (actorId: string, slug: string, id: string) {
  const { workspace, role, project } = yield* requireMemberProject(actorId, slug, id)
  if (!canDeleteProjects(role)) {
    return yield* new Forbidden({ message: 'Only owners and admins can delete projects' })
  }
  yield* (yield* Projects).delete(project.id)
  yield* announce(workspace.id, true)
})

/** Any member may add workspace members to a project. Adding someone already on it is fine. */
export const addProjectMember = Effect.fn('projects.addMember')(function* (actorId: string, slug: string, projectId: string, userId: string) {
  const { workspace, project } = yield* requireMemberProject(actorId, slug, projectId)
  if (!(yield* (yield* Projects).addMember(workspace.id, project.id, userId))) {
    return yield* new Invalid({ message: 'Only members of this workspace can be on its projects' })
  }
  yield* announce(workspace.id)
})

/** Any member may take someone off a project. Removing someone not on it is fine. */
export const removeProjectMember = Effect.fn('projects.removeMember')(function* (actorId: string, slug: string, projectId: string, userId: string) {
  const { workspace, project } = yield* requireMemberProject(actorId, slug, projectId)
  yield* (yield* Projects).removeMember(project.id, userId)
  yield* announce(workspace.id)
})

/** A project's updates, newest first. */
export const listProjectUpdates = Effect.fn('projects.listUpdates')(function* (actorId: string, slug: string, projectId: string) {
  const { project } = yield* requireMemberProject(actorId, slug, projectId)
  return yield* (yield* ProjectUpdates).list(project.id)
})

/** Any member may post; the newest update is the project's health. `max` caps the project's updates. */
export const postProjectUpdate = Effect.fn('projects.postUpdate')(function* (actorId: string, slug: string, projectId: string, { health, body }: { health: ProjectUpdate['health'], body: string }, max: number) {
  const { workspace, project } = yield* requireMemberProject(actorId, slug, projectId)
  const update: ProjectUpdate = {
    id: crypto.randomUUID(),
    projectId: project.id,
    authorId: actorId,
    health,
    body,
    createdAt: yield* Clock.currentTimeMillis,
    editedAt: null
  }
  if (!(yield* (yield* ProjectUpdates).create(update, max))) {
    return yield* new Invalid({ message: `A project can have up to ${max} updates. Delete old ones first.` })
  }
  yield* announce(workspace.id)
  return update
})

const requireOwnUpdate = Effect.fn(function* (actorId: string, slug: string, projectId: string, updateId: string) {
  const { workspace, project } = yield* requireMemberProject(actorId, slug, projectId)
  const update = yield* (yield* ProjectUpdates).find(project.id, updateId)
  if (!update) {
    return yield* new NotFound({ message: 'Update not found' })
  }
  if (update.authorId !== actorId) {
    return yield* new Forbidden({ message: 'Only the author can change this update' })
  }
  return { workspace, update }
})

export const editProjectUpdate = Effect.fn('projects.editUpdate')(function* (actorId: string, slug: string, projectId: string, updateId: string, patch: ProjectUpdatePatch) {
  const { workspace, update } = yield* requireOwnUpdate(actorId, slug, projectId, updateId)
  const edited = yield* (yield* ProjectUpdates).edit(update.id, actorId, { ...patch, editedAt: yield* Clock.currentTimeMillis })
  if (!edited) {
    return yield* new NotFound({ message: 'Update not found' })
  }
  yield* announce(workspace.id)
  return edited
})

export const deleteProjectUpdate = Effect.fn('projects.deleteUpdate')(function* (actorId: string, slug: string, projectId: string, updateId: string) {
  const { workspace, update } = yield* requireOwnUpdate(actorId, slug, projectId, updateId)
  if (!(yield* (yield* ProjectUpdates).delete(update.id, actorId))) {
    return yield* new NotFound({ message: 'Update not found' })
  }
  yield* announce(workspace.id)
})

const milestoneTaken = (name: string) => new Conflict({ message: `This project already has a milestone called "${name}"` })

/** Any member may add one; `max` caps the project's. Milestones reach the apps through the workspace shell. */
export const createMilestone = Effect.fn('projects.createMilestone')(function* (actorId: string, slug: string, projectId: string, data: NewMilestoneInput, max: number) {
  const { workspace, project } = yield* requireMemberProject(actorId, slug, projectId)
  const milestone: Milestone = { id: crypto.randomUUID(), projectId: project.id, name: data.name, targetDate: data.targetDate ?? null }
  const result = yield* (yield* ProjectMilestones).create(milestone, max)
  if (result === 'full') {
    return yield* new Invalid({ message: `A project can have up to ${max} milestones.` })
  }
  if (result === 'taken') {
    return yield* milestoneTaken(milestone.name)
  }
  yield* announce(workspace.id)
  return milestone
})

const requireMilestone = Effect.fn(function* (actorId: string, slug: string, projectId: string, milestoneId: string) {
  const { workspace, project } = yield* requireMemberProject(actorId, slug, projectId)
  const milestone = yield* (yield* ProjectMilestones).find(project.id, milestoneId)
  if (!milestone) {
    return yield* new NotFound({ message: 'Milestone not found' })
  }
  return { workspace, milestone }
})

export const updateMilestone = Effect.fn('projects.updateMilestone')(function* (actorId: string, slug: string, projectId: string, milestoneId: string, patch: MilestoneChanges) {
  const { workspace, milestone } = yield* requireMilestone(actorId, slug, projectId, milestoneId)
  if (!(yield* (yield* ProjectMilestones).update(milestone.id, patch))) {
    return yield* milestoneTaken(patch.name ?? milestone.name)
  }
  yield* announce(workspace.id)
  return { ...milestone, ...patch }
})

/** Its issues stay in the project, with no milestone. */
export const deleteMilestone = Effect.fn('projects.deleteMilestone')(function* (actorId: string, slug: string, projectId: string, milestoneId: string) {
  const { workspace, milestone } = yield* requireMilestone(actorId, slug, projectId, milestoneId)
  yield* (yield* ProjectMilestones).delete(milestone.id)
  // Its issues changed, and their activity names it.
  yield* announce(workspace.id, true)
})
