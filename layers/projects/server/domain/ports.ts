import { Context, Effect } from 'effect'
import type { Effectful } from '#layers/core/server/db/port'
import type { ProjectStatus } from '#layers/workspace/shared/domain'
import type { Milestone } from '#layers/workspace/shared/types'
import type { ProjectHealth, ProjectSummary, ProjectUpdate } from '../../shared/projects'

export interface NewProject {
  id: string
  name: string
  description: string
  status: ProjectStatus
  leadId: string | null
  targetDate: string | null
}

export type ProjectPatch = Partial<Omit<NewProject, 'id'> & { repoUrl: string | null }>

export interface ProjectRepository {
  /** The workspace's projects by name; progress counts live issues of `teamIds` only. */
  list(workspaceId: string, teamIds: string[]): Promise<ProjectSummary[]>
  find(workspaceId: string, id: string, teamIds: string[]): Promise<ProjectSummary | undefined>
  /**
   * Adds the project unless the workspace already has `max` projects (`full`) or one of that
   * name in any case (`taken`). The cap is checked in the same statement as the insert.
   */
  create(workspaceId: string, project: NewProject, max: number): Promise<'created' | 'taken' | 'full'>
  /** False if the new name is taken. */
  update(id: string, patch: ProjectPatch): Promise<boolean>
  /** Its issues stay, out of any project. */
  delete(id: string): Promise<void>
  /**
   * Adds them unless they aren't a member of the workspace (false), checked in the same
   * statement. Adding someone already on it changes nothing.
   */
  addMember(workspaceId: string, projectId: string, userId: string): Promise<boolean>
  removeMember(projectId: string, userId: string): Promise<void>
}

export interface ProjectMilestoneRepository {
  find(projectId: string, id: string): Promise<Milestone | undefined>
  /**
   * Adds it unless the project already has `max` milestones (`full`) or one of that name in
   * any case (`taken`). The cap is checked in the same statement as the insert.
   */
  create(milestone: Milestone, max: number): Promise<'created' | 'taken' | 'full'>
  /** False if the new name is taken in the project. */
  update(id: string, patch: Partial<Pick<Milestone, 'name' | 'targetDate'>>): Promise<boolean>
  /** Its issues stay in the project, with no milestone. */
  delete(id: string): Promise<void>
}

export interface ProjectUpdateRepository {
  /** Newest first. */
  list(projectId: string): Promise<ProjectUpdate[]>
  find(projectId: string, id: string): Promise<ProjectUpdate | undefined>
  /** Adds it unless the project already has `max` updates (false); checked in the same statement. */
  create(update: ProjectUpdate, max: number): Promise<boolean>
  /** Only the author's own update changes; false if there is none. */
  edit(id: string, authorId: string, patch: { health?: ProjectHealth, body?: string, editedAt: number }): Promise<ProjectUpdate | undefined>
  /** Only the author's own update goes; false if there is none. */
  delete(id: string, authorId: string): Promise<boolean>
}

/** A project just created, with the workspace it is in. */
export type CreatedProject = ProjectSummary & { workspaceId: string }

/**
 * What the projects layer tells others after a write (M4 S11, D2), so projects never imports
 * them. The ideas layer provides it; by default every hook does nothing. A hook forks its work:
 * it never blocks or fails the write that reported it (the use-case also guards against a hook
 * that fails).
 *
 * Contract for providers: the use-case starts the hook at once, so everything up to the hook's
 * first wait runs before the write answers. Do only cheap bookkeeping there (register, fork);
 * never compute or do I/O synchronously.
 */
export interface ProjectHooksShape {
  /** A project was created and the response is built. */
  readonly onCreated: (project: CreatedProject) => Effect.Effect<void>
}

export class ProjectHooks extends Context.Reference<ProjectHooksShape>('knbun/projects/ProjectHooks', {
  defaultValue: (): ProjectHooksShape => ({ onCreated: () => Effect.void })
}) {}

// The same ports for Effect use-cases. A database failure is a defect.
export class Projects extends Context.Service<Projects, Effectful<ProjectRepository>>()('knbun/projects/Projects') {}
export class ProjectMilestones extends Context.Service<ProjectMilestones, Effectful<ProjectMilestoneRepository>>()('knbun/projects/ProjectMilestones') {}
export class ProjectUpdates extends Context.Service<ProjectUpdates, Effectful<ProjectUpdateRepository>>()('knbun/projects/ProjectUpdates') {}
