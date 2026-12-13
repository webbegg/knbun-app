import { Schema } from 'effect'
import { MEMBER_ROLES, PROJECT_STATUS_VALUES, WORKFLOW_STATE_TYPES } from './domain'

// Each schema is the API's wire contract; each type is derived from it, so the two cannot drift.

/** An array the app may treat as a plain (mutable) array, as before. */
const List = <S extends Schema.Top>(item: S) => Schema.mutable(Schema.Array(item))

export const Workspace = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  slug: Schema.String
})
export type Workspace = typeof Workspace.Type

export const WorkflowState = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  type: Schema.Literals(WORKFLOW_STATE_TYPES),
  color: Schema.String,
  position: Schema.Number
})
export type WorkflowState = typeof WorkflowState.Type

export const Team = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  key: Schema.String
})
export type Team = typeof Team.Type

export const TeamWithStates = Schema.Struct({
  ...Team.fields,
  /** Archived teams are hidden from the sidebar and their issues are read-only. */
  archived: Schema.Boolean,
  states: List(WorkflowState),
  memberIds: List(Schema.String)
})
export type TeamWithStates = typeof TeamWithStates.Type

export const Member = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  /** Agents work through API tokens (see the agents layer). */
  kind: Schema.Literals(['human', 'agent'])
})
export type Member = typeof Member.Type

/** A workspace-wide label. Issues of any team can have several. */
export const Label = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  /** "#rrggbb". */
  color: Schema.String
})
export type Label = typeof Label.Type

/** A workspace-wide project. Issues of any team can be in one, an issue in at most one. */
export const Project = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  status: Schema.Literals(PROJECT_STATUS_VALUES),
  /** A workspace member, or null. */
  leadId: Schema.NullOr(Schema.String),
  /** "YYYY-MM-DD", or null. */
  targetDate: Schema.NullOr(Schema.String),
  /** The git remote of the project's code, or null. */
  repoUrl: Schema.NullOr(Schema.String)
})
export type Project = typeof Project.Type

/** A stage of a project. An issue of the project can be in one. */
export const Milestone = Schema.Struct({
  id: Schema.String,
  projectId: Schema.String,
  name: Schema.String,
  /** "YYYY-MM-DD", or null. */
  targetDate: Schema.NullOr(Schema.String)
})
export type Milestone = typeof Milestone.Type

/** Everything the app shell needs to render a workspace for the signed-in user. */
export const WorkspaceShell = Schema.Struct({
  workspace: Workspace,
  role: Schema.Literals(MEMBER_ROLES),
  teams: List(TeamWithStates),
  members: List(Member),
  /** By name. */
  labels: List(Label),
  /** By name. */
  projects: List(Project),
  /** Of every project, each project's in order: by target date, undated last. */
  milestones: List(Milestone)
})
export type WorkspaceShell = typeof WorkspaceShell.Type

/** A new workspace and the team it starts with. */
export const CreatedWorkspace = Schema.Struct({ workspace: Workspace, team: Team })
export type CreatedWorkspace = typeof CreatedWorkspace.Type
