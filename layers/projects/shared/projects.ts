import { Effect, Option, Schema } from 'effect'
import { PROJECT_STATUS_VALUES } from '#layers/workspace/shared/domain'
import type { MemberRole } from '#layers/workspace/shared/domain'
import { Project } from '#layers/workspace/shared/types'

export const ProjectProgress = Schema.Struct({
  /** Issues in a completed status. */
  completed: Schema.Number,
  /** Issues that count towards the project: all but canceled ones. */
  total: Schema.Number
})
export type ProjectProgress = typeof ProjectProgress.Type

/** How a project is going, as its latest update says. */
export const PROJECT_HEALTHS = [
  { value: 'on_track', label: 'On track', color: '#4cb782', icon: 'i-lucide-circle-check' },
  { value: 'at_risk', label: 'At risk', color: '#f2994a', icon: 'i-lucide-circle-alert' },
  { value: 'off_track', label: 'Off track', color: '#eb5757', icon: 'i-lucide-circle-x' }
] as const
export type ProjectHealth = typeof PROJECT_HEALTHS[number]['value']
export const PROJECT_HEALTH_VALUES = PROJECT_HEALTHS.map(h => h.value) as [ProjectHealth, ...ProjectHealth[]]

const Health = Schema.Literals(PROJECT_HEALTH_VALUES)

/** A project as the projects pages show it. Progress only counts issues of the viewer's teams. */
export const ProjectSummary = Schema.Struct({
  ...Project.fields,
  /** Markdown. */
  description: Schema.String,
  progress: ProjectProgress,
  /** Epoch milliseconds. */
  createdAt: Schema.Number,
  /** From the latest update; null before the first one. */
  health: Schema.NullOr(Health),
  /** When the latest update was posted (epoch ms), or null. */
  lastUpdateAt: Schema.NullOr(Schema.Number),
  /** People on it besides the lead, in the order they were added. */
  memberIds: Schema.mutable(Schema.Array(Schema.String))
})
export type ProjectSummary = typeof ProjectSummary.Type
export const ProjectSummaries = Schema.mutable(Schema.Array(ProjectSummary))

/** A post on a project: how it's going, and why. */
export const ProjectUpdate = Schema.Struct({
  id: Schema.String,
  projectId: Schema.String,
  /** Null once the author's account is gone. */
  authorId: Schema.NullOr(Schema.String),
  health: Health,
  /** Markdown. */
  body: Schema.String,
  /** Epoch milliseconds. */
  createdAt: Schema.Number,
  /** Epoch milliseconds of the last edit, or null. */
  editedAt: Schema.NullOr(Schema.Number)
})
export type ProjectUpdate = typeof ProjectUpdate.Type
export const ProjectUpdates = Schema.mutable(Schema.Array(ProjectUpdate))

export const PROJECTS_PER_WORKSPACE_MAX = 500
export const PROJECT_DESCRIPTION_MAX = 10_000
export const PROJECT_UPDATE_MAX = 10_000
/** The project page loads them all, so keep it bounded. */
export const UPDATES_PER_PROJECT_MAX = 1000

// Request schemas. Optional fields are `optionalKey` (absent, never undefined): JSON has no
// undefined. A patch must change something.
const somethingToUpdate = Schema.makeFilter((patch: object) => Object.keys(patch).length > 0 || 'Nothing to update')

const UpdateBody = Schema.Trim.check(
  Schema.isMinLength(1, { message: 'Write what changed' }),
  Schema.isMaxLength(PROJECT_UPDATE_MAX, { message: `Use at most ${PROJECT_UPDATE_MAX} characters` })
)

export const ProjectUpdatePayload = Schema.Struct({ health: Health, body: UpdateBody })
export type ProjectUpdateInput = typeof ProjectUpdatePayload.Encoded

export const EditProjectUpdatePayload = Schema.Struct({ health: Schema.optionalKey(Health), body: Schema.optionalKey(UpdateBody) })
  .check(somethingToUpdate)
export type EditProjectUpdateInput = typeof EditProjectUpdatePayload.Encoded
export type ProjectUpdatePatch = typeof EditProjectUpdatePayload.Type

const ProjectName = Schema.Trim.check(Schema.isMinLength(1, { message: 'Enter a project name' }), Schema.isMaxLength(80, { message: 'Use at most 80 characters' }))

/** Whether `name` would be accepted as a project name (the create form's check). */
export const isProjectName = (name: string): boolean => Option.isSome(Schema.decodeUnknownOption(ProjectName)(name))

const Id = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(64))
const Description = Schema.String.check(Schema.isMaxLength(PROJECT_DESCRIPTION_MAX, { message: `Use at most ${PROJECT_DESCRIPTION_MAX} characters` }))
const Status = Schema.Literals(PROJECT_STATUS_VALUES)

/** A real calendar day as "YYYY-MM-DD". */
const TargetDate = Schema.String.check(
  Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/, { message: 'Use a date like 2027-03-31' }),
  Schema.makeFilter((day: string) => {
    // "2027-02-30" is either an invalid date or rolls over to March, depending on the engine.
    const date = new Date(`${day}T00:00:00Z`)
    return (!Number.isNaN(date.getTime()) && date.toISOString().startsWith(day)) || 'That date does not exist'
  })
)
const MaybeTargetDate = Schema.optionalKey(Schema.NullOr(TargetDate))

export const CreateProjectPayload = Schema.Struct({
  name: ProjectName,
  description: Schema.optionalKey(Description),
  status: Status.pipe(Schema.withDecodingDefaultKey(Effect.succeed('planned' as const))),
  leadId: Schema.optionalKey(Schema.NullOr(Id)),
  targetDate: MaybeTargetDate
})
export type CreateProjectInput = typeof CreateProjectPayload.Encoded
export type NewProjectInput = typeof CreateProjectPayload.Type

export const REPO_URL_MAX = 500

const HOST = '[A-Za-z0-9][A-Za-z0-9.-]*'
const PATH = '(?!-)[\\w.-]+(?:/[\\w.-]+)*'
/** 1–65535, no leading zero. */
const PORT = '(?:[1-9]\\d{0,3}|[1-5]\\d{4}|6[0-4]\\d{3}|65[0-4]\\d{2}|655[0-2]\\d|6553[0-5])'
/**
 * `https://<host>/<path>`, `ssh://[git@]<host>[:port 1–65535]/<path>` or `git@<host>:<path>`. No
 * credentials, query, fragment or whitespace, and no host or path starting with `-`, so a
 * later clone can't be turned into an option or leak a token.
 */
const REPO_URL = new RegExp(`^(?:https://${HOST}/${PATH}|ssh://(?:git@)?${HOST}(?::${PORT})?/${PATH}|git@${HOST}:${PATH})$`)

/** A git remote the project's code lives at. */
export const RepoUrl = Schema.String.check(
  Schema.isMaxLength(REPO_URL_MAX, { message: `Use at most ${REPO_URL_MAX} characters` }),
  Schema.isPattern(REPO_URL, { message: 'Use a git URL like https://github.com/acme/app or git@github.com:acme/app.git' })
)

export const UpdateProjectPayload = Schema.Struct({
  name: Schema.optionalKey(ProjectName),
  description: Schema.optionalKey(Description),
  status: Schema.optionalKey(Status),
  leadId: Schema.optionalKey(Schema.NullOr(Id)),
  targetDate: MaybeTargetDate,
  /** Null clears it. */
  repoUrl: Schema.optionalKey(Schema.NullOr(RepoUrl))
}).check(somethingToUpdate)
export type UpdateProjectInput = typeof UpdateProjectPayload.Encoded
export type ProjectChanges = typeof UpdateProjectPayload.Type

/** The workspace shell loads every project's, so keep them bounded. */
export const MILESTONES_PER_PROJECT_MAX = 50

const MilestoneName = Schema.Trim.check(Schema.isMinLength(1, { message: 'Enter a milestone name' }), Schema.isMaxLength(80, { message: 'Use at most 80 characters' }))

export const CreateMilestonePayload = Schema.Struct({ name: MilestoneName, targetDate: MaybeTargetDate })
export type CreateMilestoneInput = typeof CreateMilestonePayload.Encoded
export type NewMilestoneInput = typeof CreateMilestonePayload.Type

export const UpdateMilestonePayload = Schema.Struct({ name: Schema.optionalKey(MilestoneName), targetDate: MaybeTargetDate })
  .check(somethingToUpdate)
export type UpdateMilestoneInput = typeof UpdateMilestonePayload.Encoded
export type MilestoneChanges = typeof UpdateMilestonePayload.Type

/** Anyone creates and edits projects; only owners and admins delete them, as that takes every issue out. */
export function canDeleteProjects(role: MemberRole): boolean {
  return role !== 'member'
}

/**
 * Progress over these issues, the way the server counts it: completed ones out of all
 * but the canceled. `stateType` maps a status id to its kind.
 */
export function issuesProgress(issues: readonly { stateId: string }[], stateType: ReadonlyMap<string, string>): ProjectProgress {
  const types = issues.map(issue => stateType.get(issue.stateId))
  return {
    completed: types.filter(type => type === 'completed').length,
    total: types.filter(type => type !== 'canceled').length
  }
}

/** Whether someone is on the project, as its lead or a member: "my projects". */
export function isOnProject(project: Pick<ProjectSummary, 'leadId' | 'memberIds'>, userId: string): boolean {
  return userId !== '' && (project.leadId === userId || project.memberIds.includes(userId))
}

/** Completed share of the project, 0–1 (0 with nothing to do). */
export function progressRatio({ completed, total }: ProjectProgress): number {
  return total === 0 ? 0 : completed / total
}
