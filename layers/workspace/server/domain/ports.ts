import { Context } from 'effect'
import type { Effect } from 'effect'
import type { MemberRole, WorkflowStateTemplate } from '../../shared/domain'
import type { Label, Member, Milestone, Project, Team, TeamWithStates, Workspace } from '../../shared/types'

export interface NewWorkspace {
  workspace: Workspace
  ownerId: string
  team: Team
  states: readonly WorkflowStateTemplate[]
}

export interface WorkspaceRepository {
  /** Atomically creates the workspace, owner membership, first team and its states. Returns false if the slug is taken. */
  createWithDefaults(input: NewWorkspace): Promise<boolean>
  listForUser(userId: string): Promise<Workspace[]>
  /** Resolves the workspace only if the user is a member of it. */
  findMembership(slug: string, userId: string): Promise<{ workspace: Workspace, role: MemberRole } | undefined>
  /** Teams of the workspace that the user belongs to, with states and member ids. */
  listTeamsWithStates(workspaceId: string, userId: string): Promise<TeamWithStates[]>
  listMembers(workspaceId: string): Promise<Member[]>
  /** By name. */
  listLabels(workspaceId: string): Promise<Label[]>
  /** By name. */
  listProjects(workspaceId: string): Promise<Project[]>
  /** Every project's milestones, each project's by target date (undated last), then age. */
  listMilestones(workspaceId: string): Promise<Milestone[]>
}

/** The same port for Effect use-cases. A database failure is a defect. */
export class Workspaces extends Context.Service<Workspaces, {
  readonly [K in keyof WorkspaceRepository]: (...args: Parameters<WorkspaceRepository[K]>) => Effect.Effect<Awaited<ReturnType<WorkspaceRepository[K]>>>
}>()('knbun/workspace/Workspaces') {}
