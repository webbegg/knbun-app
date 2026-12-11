import type { MemberRole, WorkflowStateType } from './domain'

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

/** Everything the app shell needs to render a workspace for the signed-in user. */
export interface WorkspaceShell {
  workspace: Workspace
  role: MemberRole
  teams: TeamWithStates[]
  members: Member[]
  /** By name. */
  labels: Label[]
}
