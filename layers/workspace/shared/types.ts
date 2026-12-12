import type { MemberRole, ProjectStatus, WorkflowStateType } from './domain'

export interface Workspace {
  id: string
  name: string
  slug: string
}

export interface WorkflowState {
  id: string
  name: string
  type: WorkflowStateType
  color: string
  position: number
}

export interface Team {
  id: string
  name: string
  key: string
}

export interface TeamWithStates extends Team {
  /** Archived teams are hidden from the sidebar and their issues are read-only. */
  archived: boolean
  states: WorkflowState[]
  memberIds: string[]
}

export interface Member {
  id: string
  name: string
  /** Agents work through API tokens (see the agents layer). */
  kind: 'human' | 'agent'
}

/** A workspace-wide label. Issues of any team can have several. */
export interface Label {
  id: string
  name: string
  /** "#rrggbb". */
  color: string
}

/** A workspace-wide project. Issues of any team can be in one, an issue in at most one. */
export interface Project {
  id: string
  name: string
  status: ProjectStatus
  /** A workspace member, or null. */
  leadId: string | null
  /** "YYYY-MM-DD", or null. */
  targetDate: string | null
}

/** A stage of a project. An issue of the project can be in one. */
export interface Milestone {
  id: string
  projectId: string
  name: string
  /** "YYYY-MM-DD", or null. */
  targetDate: string | null
}

/** Everything the app shell needs to render a workspace for the signed-in user. */
export interface WorkspaceShell {
  workspace: Workspace
  role: MemberRole
  teams: TeamWithStates[]
  members: Member[]
  /** By name. */
  labels: Label[]
  /** By name. */
  projects: Project[]
  /** Of every project, each project's in order: by target date, undated last. */
  milestones: Milestone[]
}
